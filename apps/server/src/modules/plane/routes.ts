import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { assertMay } from '../permissions/index.js';
import { checkKey, type PlaneProblem } from './client.js';
import type { PlaneConnection } from './connection.js';

export type PlaneRouteOptions = {
  connection: PlaneConnection;
  /** Answers the request itself and returns nothing when nobody is signed in. */
  requireUser(request: FastifyRequest, reply: FastifyReply): Promise<User | undefined>;
};

const PATH = '/api/plugins/plane';
const bodySchema = z.object({ address: z.string(), key: z.string() });

/** None of them is 401: the web app takes every 401 as "signed out". */
const PROBLEMS: Record<PlaneProblem, { status: number; message: string }> = {
  invalid_key: { status: 400, message: 'Plane does not accept this key.' },
  plane_busy: { status: 429, message: 'Plane is busy. Try again in a minute.' },
  not_plane: { status: 502, message: 'This address does not answer like Plane.' },
};

/** The address as it is kept, or why it cannot be one of a Plane. */
function addressOf(text: string): { address: string } | { message: string } {
  const address = text.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address))
    return { message: 'Enter an address that starts with http:// or https://.' };
  const { username, password } = new URL(address);
  if (username || password)
    return { message: 'Enter an address without a name or password in it.' };
  return { address };
}

export function registerPlaneRoutes(
  app: FastifyInstance,
  { connection, requireUser }: PlaneRouteOptions,
): void {
  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(request, reply);
    if (user) assertMay(user, 'manageAccounts');
    return user;
  };

  app.get(PATH, async (request, reply) =>
    (await requireAdmin(request, reply)) ? connection.status() : reply,
  );
  app.put(PATH, async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return reply;
    const refuse = (status: number, error: string, message: string) =>
      reply.code(status).send({ error, message });
    if (!connection.isSetUp)
      return refuse(
        409,
        'not_set_up',
        'This server is not set up for Plane. Set PLUGIN_KEY_SECRET.',
      );
    const body = bodySchema.safeParse(request.body);
    if (!body.success)
      return refuse(400, 'invalid_request', 'Enter the address and the API key of Plane.');
    const target = addressOf(body.data.address);
    if ('message' in target) return refuse(400, 'invalid_address', target.message);
    const key = body.data.key.trim();
    const checked = await checkKey(target.address, key);
    if ('problem' in checked) {
      const { status, message } = PROBLEMS[checked.problem];
      return refuse(status, checked.problem, message);
    }
    await connection.save(target.address, key, checked.workspaceId);
    return connection.status();
  });
  app.delete(PATH, async (request, reply) => {
    if (!(await requireAdmin(request, reply))) return reply;
    await connection.remove();
    return connection.status();
  });
}
