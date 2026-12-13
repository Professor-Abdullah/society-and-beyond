// Minimal Deno typings so `npm run typecheck:functions` can check Edge Functions with tsc.
// Not used at runtime; Supabase Edge Runtime provides the real Deno namespace.
declare namespace Deno {
  const env: { get(key: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): void;
}
