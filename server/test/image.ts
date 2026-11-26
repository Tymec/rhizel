/** Must match the db image in deploy/docker-compose.yml and the root dev:db script (image-tags.test.ts checks). */
export const POSTGRES_IMAGE = "timescale/timescaledb:2.32.1-pg16";
/** Must match the mosquitto image in deploy/docker-compose.yml and the root dev:mqtt script (image-tags.test.ts checks). */
export const MOSQUITTO_IMAGE = "eclipse-mosquitto:2.1.4-alpine";
