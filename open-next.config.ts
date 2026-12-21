import { defineCloudflareConfig } from '@opennextjs/cloudflare'
import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache'
import memoryQueue from '@opennextjs/cloudflare/overrides/queue/memory-queue'

/**
 * How Next's cache maps onto Cloudflare.
 *
 * - incrementalCache (R2): where ISR pages and `unstable_cache` entries live.
 *   Every `export const revalidate` page and the 12 `unstable_cache` calls
 *   read and write here.
 * - queue (memory): time-based revalidation. When a cached page passes its
 *   `revalidate` window, the worker re-requests it through the
 *   WORKER_SELF_REFERENCE binding in wrangler.jsonc. De-duped per isolate,
 *   which is enough for a handful of revalidating routes; the Durable Object
 *   queue is the upgrade if that ever stops being true.
 * - no tagCache: nothing in the app calls `revalidateTag` or
 *   `revalidatePath` (the `tags:` on `unstable_cache` are labels nothing
 *   invalidates), so there is no on-demand revalidation to coordinate. Add
 *   the D1 tag cache at the same time as the first `revalidateTag` call.
 */
export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
  queue: memoryQueue,
})
