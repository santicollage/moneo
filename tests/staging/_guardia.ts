// Pendiente (F5-07a): la guardia real llega en el commit del código.
export const ORIGEN_STAGING = "https://moneo-staging.vercel.app";

export function exigirStaging(
  env: Record<string, string | undefined> = process.env,
  esperado: string = ORIGEN_STAGING,
): string {
  return env.STAGING_ORIGIN ?? esperado.slice(0, 0);
}
