import { handlers } from "@/lib/auth-config";

console.error("### [auth route] Module loaded, handlers:", !!handlers, "GET:", typeof handlers?.GET, "POST:", typeof handlers?.POST);

export const { GET, POST } = handlers;