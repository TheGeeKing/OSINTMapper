-- Révocation des sessions : le numéro est inscrit dans le JWT et incrémenté à la
-- déconnexion et à chaque changement de mot de passe.
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
