# Rwaft: product vision for the autopilot

Every autopilot cycle reads this file fresh, so edit it whenever your priorities change. The more specific it is, the better the ideas.

## What Rwaft is

A Vercel-style deployment platform with AI app generation: connect a Git repo, or describe an app and let AI generate it, and Rwaft builds, deploys and hosts it.

## Who it's for

<!-- Replace with your real audience, e.g. "indie developers and students who want Vercel-like DX on cheap or self-hosted infrastructure". -->

## Principles

- Reliable, secure builds and deployments come before new features.
- Great developer experience: fast deploys, clear live logs, helpful error messages.
- Cheap to run and self-hostable; no paid service is required to use it.
- Every feature has tests and docs.

## Current priorities (most important first)

<!-- The autopilot leans on these hardest. Replace the examples with yours. -->
1. Preview deployments for every pull request, with a URL posted back to the PR
2. Instant rollback to any previous deployment
3. Environment variables and secrets management per project and environment
4. Custom domains with automatic TLS
5. Build caching to cut deploy times

## Out of scope: don't touch

<!-- e.g. billing, the landing page design, renaming public APIs, the database schema without a migration -->
