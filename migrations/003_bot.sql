alter table tickets drop constraint tickets_status_check;
alter table tickets add constraint tickets_status_check
  check (status in ('pending', 'in_progress', 'concluded', 'rejected', 'cancelled'));
alter table tickets add column cancelled_at timestamptz;

-- Conversation the ticket came from, so the bot can reply in the same thread.
alter table tickets add column bot_transport text check (bot_transport in ('gmail', 'simulator'));
alter table tickets add column bot_thread text;
create index tickets_bot_thread_idx on tickets(bot_transport, bot_thread);

insert into settings (key, value) values
  ('sectors', '["Produção","Financeiro","RH","Engenharia","SESMT","Portaria","Administração","Logística","Almoxarifado","Qualidade","Compras","Manutenção","PCP","Comercial","TI","Diretoria"]'),
  ('units', '["VAC","VTE","VTT","VCD"]');

-- Every message the bot received or produced. external_id deduplicates inbound mail (Message-ID).
create table bot_messages (
  id serial primary key,
  transport text not null check (transport in ('gmail', 'simulator')),
  direction text not null check (direction in ('in', 'out')),
  external_id text,
  thread text not null,
  address text not null,
  name text,
  subject text,
  body text not null,
  ticket_id integer references tickets(id),
  outcome text,
  created_at timestamptz not null default now()
);
create unique index bot_messages_external_idx on bot_messages(transport, external_id) where external_id is not null;
create index bot_messages_thread_idx on bot_messages(transport, thread, created_at);
create index bot_messages_address_idx on bot_messages(transport, address, created_at);

-- Replies waiting to be delivered. Written in the same transaction as the change that caused them.
create table outbox (
  id serial primary key,
  transport text not null check (transport in ('gmail', 'simulator')),
  thread text not null,
  to_address text not null,
  subject text not null,
  body text not null,
  in_reply_to text,
  ticket_id integer references tickets(id),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index outbox_pending_idx on outbox(transport, status, next_attempt_at);
