/// <reference types="vite/client" />

/** true in the Member Area build and local dev; false in the public standalone build. */
declare const __STUDIOFLOW_TOOL__: boolean;
/** true only in the Member Area build (base path /member/...). */
declare const __MEMBER_EMBED__: boolean;
