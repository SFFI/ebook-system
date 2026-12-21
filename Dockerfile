FROM 1panel/node:26.12.1

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_PATH=/app/data/ebook.db \
    PORT=8080

COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm config set registry https://registry.npmmirror.com && \
    npm ci --no-audit --no-fund

COPY . .
RUN npm run build && \
    mkdir -p /app/data /app/public/uploads/covers

ENV NODE_ENV=production

EXPOSE 8080

CMD ["sh", "-c", "if [ ! -f /app/data/ebook.db ]; then npx tsx scripts/seed.ts; fi && exec npx next start -H 0.0.0.0 -p 8080"]
