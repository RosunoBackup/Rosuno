"use client";

// DEV-001 (owner booking correction): the payment form drawn inside the
// Review, in place of a redirect to another page. It is Stripe's embedded
// Checkout for the Checkout Session the server already created (manual
// capture, so the card is authorized and the money is held, never taken,
// until the attorney accepts): Stripe.js is loaded from Stripe's own origin
// and Stripe draws the card fields, the authentication challenge and the
// confirmation in its own frame, so card data never reaches Rosuno. After a
// successful payment Stripe returns the page to the request, whose page
// confirms the payment with the provider before anything is shown as paid.

import { useEffect, useRef, useState } from "react";

type StripeEmbedded = {
  mount: (element: HTMLElement) => void;
  destroy: () => void;
};
type StripeFactory = (key: string) => {
  initEmbeddedCheckout: (options: {
    clientSecret: string;
  }) => Promise<StripeEmbedded>;
};

const PAYMENT_FORM_SCRIPT = "https://js.stripe.com/v3/";

function loadStripe(): Promise<StripeFactory> {
  const existing = (window as unknown as { Stripe?: StripeFactory }).Stripe;
  if (existing !== undefined) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = PAYMENT_FORM_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = (window as unknown as { Stripe?: StripeFactory }).Stripe;
      if (loaded === undefined) {
        reject(new Error("unavailable"));
      } else {
        resolve(loaded);
      }
    };
    script.onerror = () => reject(new Error("unavailable"));
    document.head.appendChild(script);
  });
}

export function EmbeddedPayment({
  clientSecret,
  publishableKey,
}: {
  readonly clientSecret: string;
  readonly publishableKey: string;
}) {
  const target = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted: StripeEmbedded | null = null;
    let cancelled = false;
    loadStripe()
      .then((factory) =>
        factory(publishableKey).initEmbeddedCheckout({ clientSecret }),
      )
      .then((checkout) => {
        if (cancelled || target.current === null) {
          checkout.destroy();
          return;
        }
        mounted = checkout;
        checkout.mount(target.current);
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      try {
        mounted?.destroy();
      } catch {
        // Already gone.
      }
    };
  }, [clientSecret, publishableKey]);
  return (
    <div className="rz-embedded-pay">
      {failed ? (
        <p className="sm" role="alert">
          The secure payment form could not load. Nothing was charged. Reload
          this page to try again; your request is kept.
        </p>
      ) : (
        <div ref={target} aria-label="Secure payment" />
      )}
    </div>
  );
}
