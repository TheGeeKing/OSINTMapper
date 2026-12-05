/** Accès typé aux champs usuels d'une valeur attrapée par `catch (e)` (type `unknown`). */
export const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const errName = (e: unknown): string => (e instanceof Error ? e.name : '');
export const errCode = (e: unknown): string | undefined => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};
