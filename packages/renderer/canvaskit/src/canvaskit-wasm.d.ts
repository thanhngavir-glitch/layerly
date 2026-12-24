declare module 'canvaskit-wasm' { export function CanvasKitInit(options: { locateFile: (file:string) => string }): Promise<any>; }

declare module 'canvaskit-wasm/bin/canvaskit.js' { const init:(options:{locateFile:(file:string)=>string})=>Promise<any>; export default init; }

declare module '../assets/canvaskit-init.js' { const init:(options:{locateFile:(file:string)=>string})=>Promise<any>; export default init; }
