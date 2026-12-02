import { adPool } from '@/server/ads/handlers';
import { route } from '@/server/http';

/** D278 (stage 3): the ads the phone rotates on the area feed or a topic (guests too). */
export const POST = route(adPool);
