// Path helpers kept free of heavy imports so the landing page can use them
// without pulling the prompt director into its bundle.
export const APP_BASE = import.meta.env.BASE_URL || '/';
// Build-time constant so the Member Area build drops the landing page entirely.
export const IS_MEMBER_EMBED = __MEMBER_EMBED__;

/** Whether this build contains the video tool. The public build only has the landing page. */
export const TOOL_ENABLED = __STUDIOFLOW_TOOL__;

/** The only way into the tool: Member Area (login + purchase check happen there). */
export const MEMBER_TOOL_URL =
  import.meta.env.VITE_MEMBER_TOOL_URL || 'https://akbaralatas.com/member/studioflow';

export function resolveAssetUrl(assetPath: string): string {
  if (!assetPath || /^https?:\/\//i.test(assetPath) || assetPath.startsWith('data:') || assetPath.startsWith('blob:')) {
    return assetPath;
  }
  const cleanBase = APP_BASE.endsWith('/') ? APP_BASE : `${APP_BASE}/`;
  return `${cleanBase}${assetPath.replace(/^\/+/, '')}`;
}
