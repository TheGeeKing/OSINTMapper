/**
 * Fait remonter les erreurs des handlers async vers le middleware d'erreur.
 *
 * Express 4 n'attrape pas les promesses rejetées : une exception dans un
 * handler `async` sans try/catch (id inconnu → P2025 de Prisma, corps de forme
 * inattendue → erreur de validation) devenait un `unhandledRejection`, et Node
 * comme bun terminent alors le process. N'importe quel compte authentifié
 * pouvait ainsi couper le service pour tout le monde.
 *
 * Même principe que le paquet `express-async-errors`, sans dépendance
 * supplémentaire : on remplace `Layer.prototype.handle_request`, qui appelle
 * chaque handler, pour brancher `.catch(next)` sur la valeur qu'il retourne.
 * À importer UNE fois, avant le montage des routes.
 */
import type { NextFunction, Request, Response } from 'express';
import Layer from 'express/lib/router/layer.js';

Layer.prototype.handle_request = function handleRequest(this: { handle: (req: Request, res: Response, next: NextFunction) => unknown }, req: Request, res: Response, next: NextFunction) {
  const fn = this.handle;
  // Les middlewares d'erreur (4 arguments) ne passent pas par ici.
  if (fn.length > 3) return next();
  try {
    const result = fn(req, res, next) as Promise<unknown> | undefined;
    if (result && typeof result.catch === 'function') result.catch(next);
  } catch (err) {
    next(err);
  }
};
