
py_exe := if os_family() == "unix" { join(justfile_dir() + '/', ".venv/bin/python") } else { join(replace(justfile_dir(), '\', '/') + '/', ".venv/Scripts/python.exe") }

# Setup virtual environment and install dependencies along with the python module in editable mode
[linux, macos]
init:
    python -m venv .venv
    {{py_exe}} -m pip install -r requirements.txt
    {{py_exe}} -m pip install -e .

[windows]
init:
    python -m venv .venv
    {{py_exe}} -m pip install -r requirements.txt
    {{py_exe}} -m pip install -e .


# Tests

[working-directory: 'tests/general']
test-general-codegen:
    {{py_exe}} ../../src/blitzbuffers schema.bzb \
        -l rust ./rust/src/schema.rs \
        -l ts ./typescript/schema.ts
    {{py_exe}} ../../src/blitzbuffers ./typescript/all_types.bzb \
        -l ts ./typescript/all_types.ts

[working-directory: 'tests/general/rust']
test-general-rust:
    cargo test

[working-directory: 'tests/general/typescript']
test-general-ts:
    npm ci --no-audit --no-fund
    npx tsc -p .
    node --test

[working-directory: 'tests/interlang']
test-interlang-codegen:
    {{py_exe}} ../../src/blitzbuffers schema.bzb \
        -l rust ./rust/src/schema.rs \
        -l cpp ./cpp/schema.h \
        -l ts ./typescript/schema.ts

[working-directory: 'tests/interlang/rust']
test-interlang-rust *args:
    cargo run -- {{args}}

[working-directory: 'tests/interlang/cpp']
test-interlang-cpp-build:
    cmake -B build
    cmake --build build --config Debug

[working-directory: 'tests/interlang/cpp']
[windows]
test-interlang-cpp *args: test-interlang-cpp-build
    ./build/Debug/cpp_tests.exe {{args}}

[working-directory: 'tests/interlang/cpp']
[linux, macos]
test-interlang-cpp *args: test-interlang-cpp-build
    ./build/cpp_tests {{args}}


[working-directory: 'tests/interlang/typescript']
test-interlang-ts-build:
    npm ci --no-audit --no-fund
    npx tsc -p .

[working-directory: 'tests/interlang/typescript']
test-interlang-ts *args: test-interlang-ts-build
    node test.ts {{args}}


test-interlang-gen: test-interlang-codegen test-interlang-cpp test-interlang-rust test-interlang-ts
test-interlang-check: (test-interlang-cpp "c") (test-interlang-rust "c") (test-interlang-ts "c")

test-gen: test-general-codegen test-interlang-codegen
test-check: test-general-rust test-general-ts test-interlang-gen test-interlang-check

test: test-gen test-check


# Benchmarking

[working-directory: 'benchmarks']
bench-codegen:
    {{py_exe}} ../src/blitzbuffers ./schemas/blitzbuffers.bzb \
        -l rust ./rust/src/blitzbuffers_generated.rs \
        -l cpp ./cpp/blitzbuffers_generated.h \
        -l ts ./typescript/src/blitzbuffers_generated.ts

[working-directory: 'benchmarks/rust']
bench-rust *args:
    cargo run --release -- {{args}}

[working-directory: 'benchmarks/cpp']
bench-cpp-build:
    cmake -B build
    cmake --build build --config Release

[working-directory: 'benchmarks/cpp']
[windows]
bench-cpp *args: bench-cpp-build
    ./build/Release/cpp_benchmarks.exe {{args}}

[working-directory: 'benchmarks/cpp']
[linux, macos]
bench-cpp *args: bench-cpp-build
    ./build/cpp_benchmarks {{args}}

[working-directory: 'benchmarks/typescript']
bench-ts *args:
    npm ci --no-audit --no-fund
    npx tsc -p .
    node src/main.ts {{args}}

bench: bench-codegen bench-cpp bench-rust bench-ts

build:
    rm -rf dist
    {{py_exe}} -m pip install build setuptools wheel
    {{py_exe}} -m build --sdist --wheel
