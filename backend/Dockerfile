FROM node:22-slim
WORKDIR /app

# OCR tooling for scanned PDF pages (pdftoppm + tesseract)
RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && mkdir -p dist/migrations dist/scripts && cp src/migrations/*.sql dist/migrations/ && cp -r scripts dist/scripts 2>/dev/null || true
EXPOSE 4000
CMD ["npm", "start"]
