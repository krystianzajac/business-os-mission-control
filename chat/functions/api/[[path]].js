// Every /api/* request goes to the router, through the front door again, so that it does not depend on the middleware.
import { enter } from '../_lib/front.js';
import { handle } from '../_lib/server.js';
export const onRequest = async ({ request, env }) => { const r = await enter(request, env); return r.refused || handle(request, r.env); };
