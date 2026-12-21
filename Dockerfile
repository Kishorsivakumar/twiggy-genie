FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY data ./data
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/twiggy.sqlite
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["npm","start"]
