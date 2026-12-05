/**
 * Renvoie l'URL si elle peut sans risque servir de `href`, sinon `undefined`.
 *
 * Les URL de fichiers et d'images viennent du graphe, donc de n'importe quel
 * collaborateur (ou d'un fichier importé). `javascript:` dans un href s'exécute
 * au clic dans l'origine de l'application, avec la session de la victime.
 * Seuls sont admis : chemins relatifs à l'origine, http(s), et data:image/.
 */
export function safeUrl(url: string | null | undefined) {
  if (typeof url !== 'string') return undefined;
  const u = url.trim();
  if (!u) return undefined;
  // Chemin relatif à l'origine ('/api/uploads/…'), mais pas '//hote' (schéma implicite)
  if (u.startsWith('/') && !u.startsWith('//')) return u;
  if (/^https?:\/\//i.test(u)) return u;
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(u)) return u;
  return undefined;
}
