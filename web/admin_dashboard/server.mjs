// Entry file for Hostinger's Node.js hosting; see documentation/HOSTING_GUIDE.md.
import { serve } from "@thudakkam/shared/scripts/serve.mjs";

await serve(import.meta.url);
