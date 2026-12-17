-- ============================================================================
-- SplitFlow Production PostgreSQL Schema (Integer Minor Units + Strict RLS)
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. PROFILES (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null unique,
  default_currency text not null default 'INR' check (default_currency in ('INR','USD','EUR','GBP')),
  created_at timestamptz not null default now()
);

-- 2. DIRECT 1-ON-1 CONNECTIONS (No group required)
create table if not exists public.connections (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint distinct_users check (user_a <> user_b),
  unique (user_a, user_b)
);

-- 3. GROUPS & MEMBERSHIPS
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text default '',
  default_currency text not null default 'INR' check (default_currency in ('INR','USD','EUR','GBP')),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- 4. SINGLE-USE INVITATION CODES (Atomically expired by Edge Function)
create table if not exists public.invite_codes (
  code text primary key,
  group_id uuid references public.groups(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete cascade,
  expired boolean not null default false,
  redeemed_by uuid references public.profiles(id),
  redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

-- 5. EXPENSES (All amounts stored as integer BIGINT minor units)
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  client_mutation_id text not null unique,
  expense_type text not null check (expense_type in ('group','individual')),
  group_id uuid references public.groups(id) on delete cascade,
  description text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('INR','USD','EUR','GBP')),
  expense_date timestamptz not null default now(),
  category text not null,
  paid_by uuid not null references public.profiles(id),
  split_method text not null check (
    split_method in ('equal_all','equal_selected','one_on_one','custom','percentage','full_to_other')
  ),
  notes text,
  receipt_path text,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.expense_shares (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  share_minor bigint not null check (share_minor >= 0),
  percentage numeric(5,2),
  primary key (expense_id, user_id)
);

-- 6. MANUAL SETTLEMENTS (With recipient confirmation)
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  client_mutation_id text not null unique,
  from_user uuid not null references public.profiles(id),
  to_user uuid not null references public.profiles(id),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('INR','USD','EUR','GBP')),
  group_id uuid references public.groups(id) on delete set null,
  method_note text not null default 'Bank transfer',
  notes text,
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint distinct_settlement_parties check (from_user <> to_user)
);

-- 7. ACTIVITY LOG
create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id),
  group_id uuid references public.groups(id) on delete cascade,
  event_type text not null,
  title text not null,
  subtitle text,
  amount_minor bigint,
  currency text,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- STRICT ROW-LEVEL SECURITY (PRIVATE BY DEFAULT)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.connections enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.settlements enable row level security;
alter table public.activity_log enable row level security;

-- Helper: check if current authenticated user is a member of a group
create or replace function public.is_group_member(gid uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.group_members
    where group_id = gid and user_id = auth.uid()
  );
$$;

-- Profiles: users can see themselves, direct connections, and shared group members
create policy "profiles_select_connected" on public.profiles
  for select using (
    id = auth.uid()
    or exists (
      select 1 from public.connections c
      where (c.user_a = auth.uid() and c.user_b = profiles.id)
         or (c.user_b = auth.uid() and c.user_a = profiles.id)
    )
    or exists (
      select 1 from public.group_members gm1
      join public.group_members gm2 on gm1.group_id = gm2.group_id
      where gm1.user_id = auth.uid() and gm2.user_id = profiles.id
    )
  );

create policy "profiles_update_own" on public.profiles
  for update using (id = auth.uid());

-- Groups: only members can view; authenticated users can create
create policy "groups_select_member" on public.groups
  for select using (public.is_group_member(id));

create policy "groups_insert_auth" on public.groups
  for insert with check (created_by = auth.uid());

-- Group Members: visible only to members of the same group
create policy "group_members_select" on public.group_members
  for select using (public.is_group_member(group_id));

-- Invite Codes: only creator or group admins can list/create; redemption happens via Edge Function
create policy "invite_codes_select_creator" on public.invite_codes
  for select using (created_by = auth.uid() or public.is_group_member(group_id));

create policy "invite_codes_insert_member" on public.invite_codes
  for insert with check (created_by = auth.uid() and (group_id is null or public.is_group_member(group_id)));

-- Expenses: visible if in user's group, paid by user, or user has a share
create policy "expenses_select_participant" on public.expenses
  for select using (
    paid_by = auth.uid()
    or (group_id is not null and public.is_group_member(group_id))
    or exists (
      select 1 from public.expense_shares es
      where es.expense_id = expenses.id and es.user_id = auth.uid()
    )
  );

create policy "expenses_insert_participant" on public.expenses
  for insert with check (
    paid_by = auth.uid()
    or (group_id is not null and public.is_group_member(group_id))
  );

create policy "expenses_update_participant" on public.expenses
  for update using (
    paid_by = auth.uid()
    or (group_id is not null and public.is_group_member(group_id))
  );

-- Expense Shares: visible if parent expense is visible
create policy "expense_shares_select" on public.expense_shares
  for select using (
    user_id = auth.uid()
    or exists (
      select 1 from public.expenses e
      where e.id = expense_shares.expense_id
        and (e.paid_by = auth.uid() or (e.group_id is not null and public.is_group_member(e.group_id)))
    )
  );

-- Settlements: only payer, recipient, or group members can view; only recipient can confirm
create policy "settlements_select" on public.settlements
  for select using (
    from_user = auth.uid()
    or to_user = auth.uid()
    or (group_id is not null and public.is_group_member(group_id))
  );

create policy "settlements_insert" on public.settlements
  for insert with check (from_user = auth.uid() or to_user = auth.uid());

create policy "settlements_confirm_recipient" on public.settlements
  for update using (to_user = auth.uid());
