// SPDX-License-Identifier: Apache-2.0

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registrableDomain, isOffDomainRedirect } from "./registrable-domain.js";

describe("registrableDomain", () => {
  it("strips www and returns eTLD+1", () => {
    assert.equal(registrableDomain("www.example.com"), "example.com");
    assert.equal(registrableDomain("example.com"), "example.com");
  });

  it("handles multi-part TLDs used by registry countries", () => {
    assert.equal(registrableDomain("cvv.org.br"), "cvv.org.br");
    assert.equal(registrableDomain("chat.cvv.org.br"), "cvv.org.br");
    assert.equal(registrableDomain("www.mhlw.go.jp"), "mhlw.go.jp");
  });
});

describe("isOffDomainRedirect", () => {
  it("allows same-domain redirects (www ↔ apex, path changes)", () => {
    assert.equal(
      isOffDomainRedirect("https://talksuicide.ca/", "https://www.talksuicide.ca/en"),
      false,
    );
    assert.equal(
      isOffDomainRedirect("https://988.ca/", "https://988.ca/help"),
      false,
    );
  });

  it("flags redirects to an unrelated registrable domain (hijack pattern)", () => {
    assert.equal(
      isOffDomainRedirect(
        "https://kaanpeteroi.org/",
        "https://unrelated-gambling.example/landing",
      ),
      true,
    );
  });
});
