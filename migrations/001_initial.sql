create table admins (
  id serial primary key,
  name text not null,
  username text not null unique,
  password_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  admin_id integer not null references admins(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_admin_idx on sessions(admin_id);

create table settings (
  key text primary key,
  value jsonb not null
);

insert into settings (key, value) values
  ('priority_minutes', '10'),
  ('business_hours', '{"start":"08:00","end":"18:00","workdays":[1,2,3,4,5],"holidays":[],"utcOffsetMinutes":-240}'),
  ('categories', '["Acesso e contas","Computadores","Sistemas e aplicativos","Rede","Impressoras"]');

create table tickets (
  id serial primary key,
  requester_name text not null,
  requester_contact text,
  sector text not null,
  unit text not null,
  subject text not null,
  description text not null default '',
  category text,
  channel text not null check (channel in ('gmail', 'google_chat')),
  status text not null default 'pending'
    check (status in ('pending', 'in_progress', 'concluded', 'rejected')),
  received_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by integer references admins(id),
  accepted_by integer references admins(id),
  accepted_at timestamptz,
  assigned_to integer references admins(id),
  rejected_by integer references admins(id),
  rejected_at timestamptz,
  rejection_reason text,
  concluded_by integer references admins(id),
  concluded_at timestamptz,
  solution text,
  priority_cleared_at timestamptz,
  priority_cleared_by integer references admins(id),
  priority_cleared_reason text,
  updated_at timestamptz not null default now()
);
create index tickets_status_idx on tickets(status, received_at desc);

-- Audit trail: every change and comment on a ticket.
create table ticket_events (
  id serial primary key,
  ticket_id integer not null references tickets(id) on delete cascade,
  admin_id integer references admins(id),
  type text not null,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index ticket_events_ticket_idx on ticket_events(ticket_id, created_at);
