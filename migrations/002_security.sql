alter table sessions add column last_seen_at timestamptz not null default now();

-- Security-relevant actions that are not tied to a ticket.
create table audit_log (
  id serial primary key,
  admin_id integer references admins(id),
  action text not null,
  ip text,
  data jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on audit_log(created_at desc);

-- Audit trails are append-only, even for the application's own database user.
create function forbid_audit_change() returns trigger language plpgsql as $$
begin
  raise exception 'audit records are append-only (%)', tg_table_name;
end;
$$;

create trigger ticket_events_append_only before update or delete on ticket_events
  for each row execute function forbid_audit_change();
create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function forbid_audit_change();
