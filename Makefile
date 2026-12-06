PORT ?= 8420
REPO ?= .

.PHONY: run serve dev build docker

run:
	python3 server.py --repo $(REPO) --port $(PORT) --open

serve:
	python3 server.py --repo $(REPO) --port $(PORT)

dev:
	npm run dev

build:
	npm run build

docker:
	docker compose up --build
