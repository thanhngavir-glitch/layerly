// The vendored CanvasKit UMD bundle is converted to an ES module in assets.
// @ts-expect-error CanvasKit bundle does not ship an ES module declaration.
import CanvasKitInit from '../assets/canvaskit-init.js';
export default CanvasKitInit as (options: { locateFile: (file: string) => string }) => Promise<any>;
