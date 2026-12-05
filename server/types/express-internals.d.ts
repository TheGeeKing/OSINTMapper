// Express n'expose pas son routeur interne ; asyncErrors.ts le patche pour que
// les handlers async rejetés atteignent le middleware d'erreur.
declare module 'express/lib/router/layer.js' {
  import type { NextFunction, Request, Response } from 'express';

  interface Layer {
    handle: (req: Request, res: Response, next: NextFunction) => unknown;
    handle_request(req: Request, res: Response, next: NextFunction): void;
  }
  const Layer: { prototype: Layer };
  export default Layer;
}
