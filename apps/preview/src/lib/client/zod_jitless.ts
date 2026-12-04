import { config } from "zod";

/**
 * Turns off Zod's run-time code generation (08-security.md: a host with a strict content
 * security policy turns on `jitless`). Zod decides whether to compile a schema when the
 * schema is created, and the core creates its schemas while its modules load, so this
 * module is imported for its effect before anything from `lilideck`: first in the client
 * hooks and first in the worker. The setting lives on `globalThis` and is shared by every
 * copy of Zod in the realm.
 */
config({ jitless: true });
