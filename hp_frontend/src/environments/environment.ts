/** Public API URL only; credentials stay on the server. */
const runtime=(globalThis as typeof globalThis & {__HAT_CONFIG__?:{apiUrl?:string}}).__HAT_CONFIG__;
export const environment={apiUrl:runtime?.apiUrl||`${location.origin}/api/v1`};
