# --- Étape 1 : compilation du tableau de bord (TypeScript → JavaScript) ---
FROM node:24-alpine AS compilation
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.web.json ./
COPY src ./src
COPY public ./public
RUN npm run build

# --- Étape 2 : image finale, sans outils de développement ---
# Node 24 exécute directement le TypeScript du serveur (aucune dépendance npm).
FROM node:24-alpine
ENV NODE_ENV=production \
    DOSSIER_DONNEES=/data \
    PORT=8080
WORKDIR /app
COPY package.json ./
COPY src/server ./src/server
COPY src/commun ./src/commun
COPY --from=compilation /app/public ./public
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:8080/api/sante >/dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server/main.ts"]
