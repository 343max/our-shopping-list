FROM oven/bun:1
WORKDIR /app
COPY server.ts ./
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/data/shopping-list.db
EXPOSE 3000
CMD ["bun", "run", "server.ts"]
