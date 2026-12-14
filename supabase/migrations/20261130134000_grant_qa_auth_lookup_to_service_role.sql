-- The QA baseline was missing the narrowly scoped reads used by the server
-- authentication and module-access resolvers. Keep them server-only.
grant select on table
  public.profiles,
  public.user_roles,
  public.cargos,
  public.role_matrix
to service_role;
