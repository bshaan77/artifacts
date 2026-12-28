FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN mkdir data && chown node:node data
COPY --from=builder /app/node_modules node_modules
COPY --from=builder /app/build/server build/server
COPY --from=builder /app/dist dist
COPY package.json ./
USER node
EXPOSE 3840
CMD ["node", "build/server/index.js"]
