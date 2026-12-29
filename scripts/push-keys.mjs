// Makes one pair of Web Push keys and says where they go. They are secrets: never commit them.
import { generateVAPIDKeys } from "web-push";

const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`Set these three on the Convex deployment (dashboard: Settings, Environment Variables).
For this checkout's local backend: pnpm convex:local env set NAME "value"

WEB_PUSH_PUBLIC_KEY=${publicKey}
WEB_PUSH_PRIVATE_KEY=${privateKey}
WEB_PUSH_SUBJECT=mailto:the-address-push-services-may-write-to@your-domain

Keep the pair. A new pair ends every device that was turned on.`);
