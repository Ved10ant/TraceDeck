FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker

RUN npm install
RUN npm run db:generate
RUN npm run --workspace=@tracedeck/database build
RUN npm run --workspace=@tracedeck/shared build
RUN npm run --workspace=@tracedeck/worker build

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app ./

CMD ["node", "apps/worker/dist/index.js"]
