/**
 * The few Deno APIs the Edge Function entry uses, declared for the Node type check of this
 * workspace only. Deno brings its own, complete types when the function runs; this file is not
 * part of the deployed function.
 */
declare namespace Deno {
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;

  namespace env {
    function get(key: string): string | undefined;
  }
}
