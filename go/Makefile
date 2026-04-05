BINDIR := bin
EXT    := $(if $(filter Windows_NT,$(OS)),.exe,)

TOOLS := config-convert pdf-split pdf-png rename env-diff csv-json dedup json-tool

.PHONY: all build test test-unit test-integration install clean

all: build

build:
	@mkdir -p $(BINDIR)
	@for tool in $(TOOLS); do \
		go build -o $(BINDIR)/$$tool$(EXT) ./cmd/$$tool && echo "  built $$tool"; \
	done

test-unit:
	go test ./internal/... -v

test-integration:
	go test ../../test/go/... -v -timeout 180s

test: test-unit test-integration

install:
	go install ./cmd/...

clean:
	rm -rf $(BINDIR)
