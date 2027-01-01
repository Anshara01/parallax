FROM node:22-bookworm-slim AS build
WORKDIR /opt/parallax
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm run test:unit && npm prune --omit=dev
FROM node:22-bookworm-slim
ARG RELEASE=local
ENV RELEASE=$RELEASE HOST=0.0.0.0 NODE_ENV=production
LABEL org.opencontainers.image.revision=$RELEASE
WORKDIR /opt/parallax
COPY --from=build /opt/parallax/node_modules node_modules
COPY --from=build /opt/parallax/dist dist
COPY --from=build /opt/parallax/public public
COPY package.json ./
COPY scripts scripts
COPY data data
# The package manager is not needed at run time and only adds findings.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn*
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
