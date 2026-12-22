-- Inbound messages the bot could not turn into a ticket are triaged by IT in the panel.
alter table bot_messages add column handled_at timestamptz;
alter table bot_messages add column handled_by integer references admins(id);

-- When the message reached the mailbox; priority counts from here.
alter table bot_messages add column received_at timestamptz;
