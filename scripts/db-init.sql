-- Local development only: creates the application database and its own login, as the
-- company DBA will do on the production SQL Server. Run by the db-init compose service.
-- APP_DB_PASSWORD comes from the environment (sqlcmd scripting variable).
if db_id(N'chamado') is null
  create database chamado;
GO

if not exists (select 1 from sys.server_principals where name = N'chamado_app')
  create login chamado_app with password = N'$(APP_DB_PASSWORD)', default_database = chamado, check_policy = on;
else
  alter login chamado_app with password = N'$(APP_DB_PASSWORD)';
GO

use chamado;
GO

-- The app applies its own migrations (tables, indexes, triggers), so it owns its database only.
if not exists (select 1 from sys.database_principals where name = N'chamado_app')
  create user chamado_app for login chamado_app;
alter role db_owner add member chamado_app;
GO
