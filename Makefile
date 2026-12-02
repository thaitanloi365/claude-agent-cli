.PHONY: all deps build test typecheck install dev credits auth-status

all: deps typecheck test

deps:
	bun install

build:
	npm run dist

test:
	bun test

typecheck:
	npx tsc --noEmit

# Put cagent, claude-agent and claude-agent-cli on your PATH (needs Node 22+).
install: deps build
	npm install -g .

dev:
	bun src/cli.tsx

credits:
	bun src/cli.tsx credits

auth-status:
	bun src/cli.tsx auth status
