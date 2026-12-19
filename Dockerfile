FROM node:22-alpine

WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run lint && npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
