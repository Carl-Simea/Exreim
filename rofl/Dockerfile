# Confidential scorer image for the Oasis ROFL app. Build for linux/amd64 and push to a public
# registry; compose.yaml pins it by digest so the measured enclave is exactly this image.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY lib ./lib
COPY rofl ./rofl
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER node
CMD ["npx", "tsx", "rofl/server.ts"]
