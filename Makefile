# Makefile — Kestrel

.DEFAULT_GOAL := help

CARGO ?= cargo
MISE ?= mise
PNPM ?= pnpm
RUSTUP ?= rustup
TOOLCHAIN_PINS ?= ./scripts/toolchain-pins.sh
WINDOWS_TARGET ?= x86_64-pc-windows-msvc

.PHONY: help clean toolchain-install toolchain-check deps-install \
	sidecars-stub sidecars-fetch \
	dev ui-dev \
	format format-check rust-check clippy windows-check windows-clippy rust-test rust-build rust-machete coverage \
	ui-lint ui-typecheck ui-test ui-build ui-audit ui-outdated \
	rust-audit deny-check rust-outdated audit outdated actions-lint scripts-test \
	bump version-check \
	build test quality-check check

##@ Getting started
help: ## Show the documented Make targets
	@awk 'BEGIN { FS = ":.*##"; printf "Usage: make <target> [VAR=value...]\n" } /^##@/ { if (shown++) printf "\n"; printf "%s\n", substr($$0, 5); next } /^[a-zA-Z0-9_.-]+:.*##/ { printf "  \033[36m%-32s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

##@ Toolchain
toolchain-install: ## Install the repository-pinned Rust, Node, pnpm, and lint/audit tools
	$(MISE) install --locked

toolchain-check: ## Verify active tool versions against mise.toml, rust-toolchain.toml, and Cargo.toml
	@set -eu; \
	expected_rust="$$($(TOOLCHAIN_PINS) rust)"; \
	expected_node="$$($(TOOLCHAIN_PINS) node)"; \
	expected_pnpm="$$($(TOOLCHAIN_PINS) pnpm)"; \
	expected_actionlint="$$($(TOOLCHAIN_PINS) actionlint)"; \
	expected_shellcheck="$$($(TOOLCHAIN_PINS) shellcheck)"; \
	rust_version="$$($(MISE) exec -- rustc --version)"; \
	node_version="$$($(MISE) exec -- node --version)"; \
	pnpm_version="$$($(MISE) exec -- pnpm --version)"; \
	actionlint_version="$$($(MISE) exec -- actionlint -version | head -n 1)"; \
	shellcheck_version="$$($(MISE) exec -- shellcheck --version | awk '/^version:/ { print $$2 }')"; \
	case "$$rust_version" in \
		"rustc $$expected_rust "*) ;; \
		*) echo "Expected Rust $$expected_rust from mise.toml, got: $$rust_version" >&2; exit 1 ;; \
	esac; \
	test "$$node_version" = "v$$expected_node" || { echo "Expected Node v$$expected_node from mise.toml, got: $$node_version" >&2; exit 1; }; \
	test "$$pnpm_version" = "$$expected_pnpm" || { echo "Expected pnpm $$expected_pnpm from mise.toml, got: $$pnpm_version" >&2; exit 1; }; \
	test "$$actionlint_version" = "$$expected_actionlint" || { echo "Expected actionlint $$expected_actionlint from mise.toml, got: $$actionlint_version" >&2; exit 1; }; \
	test "$$shellcheck_version" = "$$expected_shellcheck" || { echo "Expected shellcheck $$expected_shellcheck from mise.toml, got: $$shellcheck_version" >&2; exit 1; }; \
	for tool in cargo-audit cargo-deny cargo-llvm-cov cargo-machete; do \
		expected="$$($(TOOLCHAIN_PINS) $$tool)"; \
		actual="$$($(MISE) exec -- cargo $${tool#cargo-} --version 2>&1 | head -n 1)"; \
		case "$$actual" in \
			*"$$expected"*) ;; \
			*) echo "Expected $$tool $$expected from mise.toml, got: $$actual" >&2; exit 1 ;; \
		esac; \
	done; \
	grep -qx "channel = \"$$expected_rust\"" rust-toolchain.toml || { echo "rust-toolchain.toml does not match the mise.toml Rust pin" >&2; exit 1; }; \
	grep -qx "rust-version = \"$$expected_rust\"" Cargo.toml || { echo "Cargo.toml rust-version does not match the mise.toml Rust pin" >&2; exit 1; }; \
	printf '%s; Node %s; pnpm %s\n' "$$rust_version" "$$node_version" "$$pnpm_version"

deps-install: ## Install frontend dependencies from the committed lockfile
	$(MISE) exec -- $(PNPM) install --frozen-lockfile

sidecars-stub: ## Ensure target-triple sidecar binaries or stubs exist for local/CI builds
	$(MISE) exec -- node scripts/prepare-sidecars.mjs

sidecars-fetch: ## Download official aria2c and yt-dlp sidecar binaries for the active platform
	$(MISE) exec -- node scripts/prepare-sidecars.mjs --download

##@ Development
dev: ## Run Tauri v2 desktop app in development mode (Linux uses platform/mock.rs)
	$(MISE) exec -- $(PNPM) tauri dev

ui-dev: ## Run only the Vite React frontend dev server
	$(MISE) exec -- $(PNPM) dev

##@ Rust workspace
format: ## Format Rust workspace sources
	$(MISE) exec -- $(CARGO) fmt --all

format-check: ## Check Rust formatting without changing files
	$(MISE) exec -- $(CARGO) fmt --all --check

rust-check: sidecars-stub ## Check every Rust workspace member on the host target
	$(MISE) exec -- $(CARGO) check --workspace

clippy: sidecars-stub ## Run strict Clippy across the Rust workspace
	$(MISE) exec -- $(CARGO) clippy --workspace --all-targets -- -D warnings

windows-check: sidecars-stub ## Cross-check the Windows platform module (x86_64-pc-windows-msvc)
	$(RUSTUP) target add $(WINDOWS_TARGET)
	$(MISE) exec -- $(CARGO) check --workspace --all-targets --target $(WINDOWS_TARGET)

windows-clippy: sidecars-stub ## Cross-lint the Windows platform module with warnings denied
	$(RUSTUP) target add $(WINDOWS_TARGET)
	$(MISE) exec -- $(CARGO) clippy --workspace --all-targets --target $(WINDOWS_TARGET) -- -D warnings

rust-test: sidecars-stub ## Run Rust workspace unit tests
	$(MISE) exec -- $(CARGO) test --workspace

rust-build: sidecars-stub ## Build Rust workspace binaries
	$(MISE) exec -- $(CARGO) build --workspace

rust-machete: ## Detect unused Rust dependencies
	$(MISE) exec -- cargo machete

coverage: ## Generate an HTML coverage report for the Rust workspace
	$(MISE) exec -- cargo llvm-cov --workspace --html

##@ Frontend UI
ui-lint: ## Lint the React TypeScript frontend
	$(MISE) exec -- $(PNPM) lint

ui-typecheck: ## Typecheck the React TypeScript frontend
	$(MISE) exec -- $(PNPM) typecheck

ui-test: ## Run React frontend unit tests
	$(MISE) exec -- $(PNPM) test

ui-build: ## Build the production React bundle
	$(MISE) exec -- $(PNPM) build

##@ Security and CI checks
rust-audit: ## Check Cargo.lock against the RustSec advisory database
	$(MISE) exec -- cargo audit

deny-check: ## Check Rust dependency licenses, advisories, sources, and bans
	$(MISE) exec -- cargo deny check --hide-inclusion-graph

ui-audit: ## Audit production pnpm dependencies
	$(MISE) exec -- $(PNPM) audit --prod

audit: ## Run RustSec and production pnpm dependency audits
	$(MAKE) rust-audit
	$(MAKE) ui-audit

rust-outdated: ## List newer direct dependencies across Rust workspace members
	CARGO="$(CARGO)" $(MISE) exec -- node scripts/run_cargo_outdated.mjs

ui-outdated: ## List newer pnpm dependencies
	PNPM="$(PNPM)" $(MISE) exec -- node scripts/run_pnpm_outdated.mjs

outdated: ## List newer direct dependencies in Rust and pnpm
	$(MAKE) rust-outdated
	$(MAKE) ui-outdated

actions-lint: ## Lint GitHub Actions workflows with pinned actionlint and shellcheck
	$(MISE) exec -- actionlint

scripts-test: ## Run tooling-script unit tests
	$(MISE) exec -- node --test "scripts/*.test.mjs"

version-check: ## Verify Cargo.toml, package.json, tauri.conf.json, and extension/manifest.json share one version
	$(MISE) exec -- node scripts/bump-version.mjs --check

bump: ## Bump synchronized project version (usage: make bump VERSION=0.2.0)
	@test -n "$(VERSION)" || { echo "Usage: make bump VERSION=x.y.z" >&2; exit 1; }
	$(MISE) exec -- node scripts/bump-version.mjs "$(VERSION)"
	$(MAKE) sidecars-stub
	$(MISE) exec -- $(CARGO) check --workspace

##@ Build and quality
build: ## Build both frontend and Rust workspace
	$(MAKE) ui-build
	$(MAKE) rust-build

test: ## Run Rust and React test suites
	$(MAKE) rust-test
	$(MAKE) ui-test

quality-check: ## Run the full local and CI quality gate
	$(MAKE) toolchain-check
	$(MAKE) version-check
	$(MAKE) scripts-test
	$(MAKE) actions-lint
	$(MAKE) format-check
	$(MAKE) rust-check
	$(MAKE) windows-clippy
	$(MAKE) clippy
	$(MAKE) rust-test
	$(MAKE) deny-check
	$(MAKE) ui-lint
	$(MAKE) ui-typecheck
	$(MAKE) ui-test
	$(MAKE) ui-build

check: quality-check ## Alias for quality-check

##@ Cleanup
clean: ## Remove Cargo and Vite build outputs
	$(MISE) exec -- $(CARGO) clean
	rm -rf dist coverage
