# Module names in the glossary

`CONTEXT.md` does not define names that belong to the implementation, such as Source Reader, Fog Query or Exploration.

## Why this is out of scope

`CONTEXT.md` is the glossary of the domain: the things the user and the app talk about (Point, Source, Leg, Explored Zone…). Source Reader, Fog Query and Exploration name modules and an API endpoint. They are meaningful to whoever reads the code, where the code itself defines them, and adding them to the glossary would blur what a domain term is.

Capitalizing them in code comments and ADRs is not a reason to define them or to rename anything.

## Prior requests

- #16: "Define Source Reader, Fog Query and Exploration in CONTEXT.md"
