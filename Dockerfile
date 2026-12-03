FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
ENV NODE_ENV=production PORT=8080 DB_FILE=/data/rank-predictor.db
VOLUME ["/data"]
EXPOSE 8080
USER node
CMD ["node", "--no-warnings", "bin/start.js"]
