-- Schema for SQL Server 2016 or later. All timestamps are UTC (datetime2(3), sysutcdatetime()).
-- JSON is stored as nvarchar(max) validated with isjson().

create table admins (
  id int identity(1, 1) not null constraint admins_pk primary key,
  name nvarchar(120) not null,
  username nvarchar(60) not null constraint admins_username_uq unique,
  password_hash nvarchar(400) not null,
  active bit not null constraint admins_active_df default 1,
  created_at datetime2(3) not null constraint admins_created_df default sysutcdatetime()
);

create table sessions (
  token_hash nvarchar(64) not null constraint sessions_pk primary key,
  admin_id int not null constraint sessions_admin_fk references admins(id) on delete cascade,
  created_at datetime2(3) not null constraint sessions_created_df default sysutcdatetime(),
  last_seen_at datetime2(3) not null constraint sessions_seen_df default sysutcdatetime(),
  expires_at datetime2(3) not null
);
create index sessions_admin_idx on sessions(admin_id);

create table settings (
  name nvarchar(60) not null constraint settings_pk primary key,
  value nvarchar(max) not null constraint settings_value_json check (isjson(value) = 1)
);

insert into settings (name, value) values
  (N'priority_minutes', N'10'),
  (N'business_hours', N'{"start":"08:00","end":"18:00","workdays":[1,2,3,4,5],"holidays":[],"utcOffsetMinutes":-240}'),
  (N'categories', N'["Acesso e contas","Computadores","Sistemas e aplicativos","Rede","Impressoras"]'),
  (N'sectors', N'["Produção","Financeiro","RH","Engenharia","SESMT","Portaria","Administração","Logística","Almoxarifado","Qualidade","Compras","Manutenção","PCP","Comercial","TI","Diretoria"]'),
  (N'units', N'["VAC","VTE","VTT","VCD"]');

create table tickets (
  id int identity(1, 1) not null constraint tickets_pk primary key,
  requester_name nvarchar(120) not null,
  requester_contact nvarchar(320) null,
  sector nvarchar(80) not null,
  unit nvarchar(80) not null,
  subject nvarchar(160) not null,
  description nvarchar(max) not null constraint tickets_description_df default N'',
  category nvarchar(60) null,
  channel nvarchar(20) not null constraint tickets_channel_ck check (channel in (N'gmail', N'google_chat')),
  status nvarchar(20) not null constraint tickets_status_df default N'pending'
    constraint tickets_status_ck check (status in (N'pending', N'in_progress', N'concluded', N'rejected', N'cancelled')),
  received_at datetime2(3) not null,
  created_at datetime2(3) not null constraint tickets_created_df default sysutcdatetime(),
  created_by int null constraint tickets_created_by_fk references admins(id),
  accepted_by int null constraint tickets_accepted_by_fk references admins(id),
  accepted_at datetime2(3) null,
  assigned_to int null constraint tickets_assigned_to_fk references admins(id),
  rejected_by int null constraint tickets_rejected_by_fk references admins(id),
  rejected_at datetime2(3) null,
  rejection_reason nvarchar(1000) null,
  concluded_by int null constraint tickets_concluded_by_fk references admins(id),
  concluded_at datetime2(3) null,
  solution nvarchar(max) null,
  priority_cleared_at datetime2(3) null,
  priority_cleared_by int null constraint tickets_priority_cleared_by_fk references admins(id),
  priority_cleared_reason nvarchar(1000) null,
  cancelled_at datetime2(3) null,
  -- Conversation the ticket came from, so the bot can reply in the same thread.
  bot_transport nvarchar(20) null constraint tickets_bot_transport_ck check (bot_transport in (N'gmail', N'simulator')),
  bot_thread nvarchar(800) null,
  updated_at datetime2(3) not null constraint tickets_updated_df default sysutcdatetime()
);
create index tickets_status_idx on tickets(status, received_at desc);
create index tickets_bot_thread_idx on tickets(bot_transport, bot_thread);

-- Audit trail: every change and comment on a ticket. Tickets are never deleted, so no cascade.
create table ticket_events (
  id int identity(1, 1) not null constraint ticket_events_pk primary key,
  ticket_id int not null constraint ticket_events_ticket_fk references tickets(id),
  admin_id int null constraint ticket_events_admin_fk references admins(id),
  type nvarchar(40) not null,
  data nvarchar(max) not null constraint ticket_events_data_df default N'{}'
    constraint ticket_events_data_json check (isjson(data) = 1),
  created_at datetime2(3) not null constraint ticket_events_created_df default sysutcdatetime()
);
create index ticket_events_ticket_idx on ticket_events(ticket_id, created_at);

-- Security-relevant actions that are not tied to a ticket.
create table audit_log (
  id int identity(1, 1) not null constraint audit_log_pk primary key,
  admin_id int null constraint audit_log_admin_fk references admins(id),
  action nvarchar(60) not null,
  ip nvarchar(64) null,
  data nvarchar(max) not null constraint audit_log_data_df default N'{}'
    constraint audit_log_data_json check (isjson(data) = 1),
  created_at datetime2(3) not null constraint audit_log_created_df default sysutcdatetime()
);
create index audit_log_created_idx on audit_log(created_at desc);

-- Every message the bot received. external_id deduplicates inbound mail (Message-ID).
create table bot_messages (
  id int identity(1, 1) not null constraint bot_messages_pk primary key,
  transport nvarchar(20) not null constraint bot_messages_transport_ck check (transport in (N'gmail', N'simulator')),
  direction nvarchar(3) not null constraint bot_messages_direction_ck check (direction in (N'in', N'out')),
  external_id nvarchar(800) null,
  thread nvarchar(800) not null,
  address nvarchar(320) not null,
  name nvarchar(200) null,
  subject nvarchar(400) null,
  body nvarchar(max) not null,
  ticket_id int null constraint bot_messages_ticket_fk references tickets(id),
  outcome nvarchar(40) null,
  -- When the message reached the mailbox; priority counts from here.
  received_at datetime2(3) null,
  -- Inbound messages the bot could not turn into a ticket are triaged by IT in the panel.
  handled_at datetime2(3) null,
  handled_by int null constraint bot_messages_handled_by_fk references admins(id),
  created_at datetime2(3) not null constraint bot_messages_created_df default sysutcdatetime()
);
create unique index bot_messages_external_uq on bot_messages(transport, external_id) where external_id is not null;
create index bot_messages_thread_idx on bot_messages(transport, thread, created_at);
create index bot_messages_address_idx on bot_messages(transport, address, created_at);

-- Replies waiting to be delivered. Written in the same transaction as the change that caused them.
create table outbox (
  id int identity(1, 1) not null constraint outbox_pk primary key,
  transport nvarchar(20) not null constraint outbox_transport_ck check (transport in (N'gmail', N'simulator')),
  thread nvarchar(800) not null,
  to_address nvarchar(320) not null,
  subject nvarchar(400) not null,
  body nvarchar(max) not null,
  in_reply_to nvarchar(800) null,
  ticket_id int null constraint outbox_ticket_fk references tickets(id),
  status nvarchar(10) not null constraint outbox_status_df default N'pending'
    constraint outbox_status_ck check (status in (N'pending', N'sent', N'failed')),
  attempts int not null constraint outbox_attempts_df default 0,
  last_error nvarchar(500) null,
  next_attempt_at datetime2(3) not null constraint outbox_next_df default sysutcdatetime(),
  created_at datetime2(3) not null constraint outbox_created_df default sysutcdatetime(),
  sent_at datetime2(3) null
);
create index outbox_pending_idx on outbox(transport, status, next_attempt_at);
GO

-- Audit trails are append-only, even for the application's own database user.
create trigger ticket_events_append_only on ticket_events after update, delete as
begin
  set nocount on;
  throw 51000, N'audit records are append-only (ticket_events)', 1;
end
GO

create trigger audit_log_append_only on audit_log after update, delete as
begin
  set nocount on;
  throw 51000, N'audit records are append-only (audit_log)', 1;
end
GO
