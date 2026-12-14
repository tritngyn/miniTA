FROM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN VITE_API_MODE=real npm run build

FROM caddy:2-alpine
COPY --from=build /app/dist /srv
