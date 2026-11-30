// Deployed as functions/_middleware.js, beside functions/_gate/ and functions/chat/ (see chat/DEPLOY.md, step 6).
import { makeGate } from './_gate/gate.js';
import { handle } from './chat/_lib/server.js';
import { accessKeys, verifyAccessJwt } from './chat/_lib/access.js';

export const onRequest = makeGate({ handle, verifyAccessJwt, accessKeys });
