import { ApiError } from "../api";

/** Message for a given field path from a 400 response, if any. */
export function fieldError(err: unknown, path: string): string | undefined {
  return err instanceof ApiError ? err.fields.find((f) => f.path === path)?.message : undefined;
}

export function Banner({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="banner" role="alert">
      {error instanceof Error ? error.message : "Algo deu errado."}
    </div>
  );
}
