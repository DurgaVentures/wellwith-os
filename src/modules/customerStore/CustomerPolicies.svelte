<script lang="ts">
  type PolicyKey = 'privacy' | 'shipping' | 'returns' | 'terms';
  type PolicySection = { heading: string; paragraphs?: string[]; bullets?: string[]; numbered?: string[] };
  type Policy = { title: string; intro: string; sections: PolicySection[] };
  let props: { initialPolicy?: PolicyKey } = $props();
  let activePolicy = $state<PolicyKey>(props.initialPolicy ?? 'privacy');
  const policyLinks: { key: PolicyKey; label: string }[] = [
    { key: 'privacy', label: 'Privacy Policy' },
    { key: 'shipping', label: 'Shipping & Delivery' },
    { key: 'returns', label: 'Returns, Exchange & Refund' },
    { key: 'terms', label: 'Terms & Conditions' }
  ];
  const policies: Record<PolicyKey, Policy> = {
    privacy: {
      title: 'Privacy Policy',
      intro: 'This Privacy Policy explains how DURGA VENTURES collects, uses, stores and shares personal information when customers access or use the WELLWITH customer store. The store is designed primarily for existing customers to place repeat orders.',
      sections: [
        { heading: '1. Information We Collect', paragraphs: ['Depending on how you use the store, we may collect your name, mobile number, account details and protected four-digit PIN credentials; delivery name, address, city, state and PIN code; order history, products purchased, quantities and order values; payment status, transaction references and refund details; and information you provide when contacting customer support. We may also receive limited technical information such as device, browser and usage data needed to operate and secure the store.'] },
        { heading: '2. How We Use Your Information', bullets: ['Create, verify and manage customer accounts and provide access to the customer store.', 'Process orders, payments, dispatches, deliveries, cancellations and refunds.', 'Save delivery details and display previous purchases to make repeat ordering easier.', 'Send order confirmations, payment updates, dispatch notifications and other service communications.', 'Respond to customer questions, complaints and support requests.', 'Maintain business records, prevent fraud, protect platform security and comply with legal obligations.', 'Send promotional messages or product offers through WhatsApp or other channels only where the required consent has been obtained.'] },
        { heading: '3. Calls, WhatsApp & Promotional Messages', paragraphs: ['We may use your mobile number to contact you about your account, orders, payments, delivery or customer support. These essential service communications may continue when necessary to fulfil an order or provide the service.', 'Promotional messages and product offers are separate from essential service communications. You may opt out of promotional communications at any time by contacting us at +91 8618486377. We will action the request within a reasonable period. Opting out of promotional messages will not prevent essential order and service updates.', 'The Customer Store lets you separately choose app order notifications, app offers, WhatsApp invoice and order communications, and WhatsApp offers. No optional choice is required to shop. App notifications also require permission on the device. Choosing WhatsApp in the store records a preference but does not verify ownership of the number or by itself authorize message delivery. We retain the dated choice, wording version and later changes as evidence of consent. Your recorded choices remain in effect until you change or withdraw them; we use a verified current number and applicable sending permissions before WhatsApp delivery.'] },
        { heading: '4. Payments', paragraphs: ['Online payments are processed by third-party payment service providers, including Razorpay where offered at checkout. DURGA VENTURES does not intentionally store full card numbers, CVV numbers, UPI PINs or banking passwords. We may retain payment status, transaction references and related records needed to reconcile orders, provide support and meet legal or accounting requirements. Payment providers process information under their own terms and privacy practices.'] },
        { heading: '5. When We Share Information', paragraphs: ['We do not sell customers’ personal information. We may share relevant information with payment service providers to process payments; India Post or other delivery partners to deliver orders; hosting, software and technical service providers who help operate and secure the store; authorised DURGA VENTURES personnel who need the information for their work; and government, regulatory or law-enforcement authorities where disclosure is required by law or necessary to protect legal rights. We share only information reasonably needed for the relevant purpose.'] },
        { heading: '6. Data Security', paragraphs: ['We use reasonable technical and organisational safeguards designed to protect personal information against unauthorised access, loss, misuse or alteration. Account PINs are handled through protected authentication systems. Customers should keep their PIN confidential and contact us promptly if they suspect unauthorised account access. No online system can be guaranteed to be completely secure.'] },
        { heading: '7. Data Retention', paragraphs: ['We retain personal information for as long as reasonably necessary to operate customer accounts, fulfil orders, provide support, maintain business and tax records, resolve disputes, prevent fraud and comply with applicable legal requirements. Information may be retained for longer where required by law. When information is no longer required, we take reasonable steps to delete it or securely de-identify it, subject to legal and operational requirements.'] },
        { heading: '8. Your Choices & Requests', paragraphs: ['You may contact us to request access to, correction of or assistance with your personal information, to update delivery details, or to opt out of promotional communications. We may need to verify your identity before acting on a request. Certain records may need to be retained to meet legal, accounting or legitimate business requirements.', 'You can change or withdraw the communication choices in My Profile at any time, disable notifications on your device, or contact customer support. Withdrawal stops future optional communications within that scope; we may retain evidence of the change where reasonably needed for compliance or disputes.'] },
        { heading: '9. Cookies & Technical Information', paragraphs: ['The store and its hosting or security services may use essential cookies or similar technologies to maintain sessions, remember necessary preferences, protect the service and understand basic technical performance. Disabling essential browser storage may affect sign-in or store functionality.'] },
        { heading: '10. Children', paragraphs: ['The customer store is intended for use by adults placing orders. We do not knowingly seek to collect personal information directly from children without appropriate involvement or authorisation of a parent or guardian. If you believe a child has provided personal information to us, please contact our support team.'] },
        { heading: '11. Changes to This Policy', paragraphs: ['We may update this Privacy Policy when our practices, services or legal requirements change. The revised version will be published on the WELLWITH website with an updated effective date.'] },
        { heading: '12. Contact & Grievance Support', paragraphs: ['For privacy questions, requests or complaints, contact DURGA VENTURES – WELLWITH at +91 8618486377 or write to/visit Shop No. 6, Upper Ground Floor, Kadri Mallikatte Market Complex, Mangalore – 575002, Karnataka, India. We aim to acknowledge grievances within 48 hours and address them within the applicable statutory timeline.'] }
      ]
    },
    shipping: {
      title: 'Shipping & Delivery Policy',
      intro: 'This Shipping & Delivery Policy explains how orders placed through the WELLWITH customer store are processed, dispatched and delivered. WELLWITH is operated by DURGA VENTURES, Mangaluru, Karnataka, India.',
      sections: [
        { heading: '1. Order Processing & Dispatch', bullets: ['All confirmed orders are generally processed and dispatched within 24 hours of order confirmation.', 'Orders are shipped through India Post, subject to service availability and operational conditions.', 'Customers are responsible for providing accurate delivery details, including their name, mobile number, complete address and PIN code.', 'Any delay caused by incomplete or incorrect address information may affect the delivery timeline.'] },
        { heading: '2. Estimated Delivery Timeline', paragraphs: ['Our estimated delivery timelines are:'], bullets: ['Bengaluru: within 2 delivery days.', 'Mysuru: within 2 delivery days.', 'Rest of Karnataka: within 5–7 delivery days.', 'These timelines are estimates and are calculated excluding Sundays, when India Post does not provide regular delivery services. Delivery timelines are subject to the destination PIN code, postal service availability and other operational conditions.'] },
        { heading: '3. Sunday & Public Holidays', bullets: ['Sundays are excluded when calculating the promised delivery timeline because India Post does not provide regular delivery services on Sundays.', 'Public holidays and postal service holidays may also affect delivery.', 'Orders may still be processed on holidays, but dispatch and delivery will depend on operational availability.'] },
        { heading: '4. Shipping Charges', paragraphs: ['Applicable shipping and handling charges, if any, will be displayed during checkout before the customer confirms payment. The final amount payable will be shown in the order summary.'] },
        { heading: '5. Order Tracking', paragraphs: ['Where tracking facilities are available through India Post, tracking details will be shared with the customer through the available communication channels. Customers may contact our support team if they need assistance with their shipment.'] },
        { heading: '6. Delivery Delays', paragraphs: ['Although we aim to deliver orders within the stated timelines, delays may occasionally occur due to postal service delays or operational disruptions; public holidays and non-delivery days; weather conditions or natural events; incorrect or incomplete delivery addresses; or other circumstances beyond our reasonable control. If an order has not arrived within the expected delivery period, customers are requested to contact our support team.'] },
        { heading: '7. Incorrect, Damaged or Missing Products', paragraphs: ['If a customer receives an incorrect, damaged or missing product, they should contact us as soon as possible after delivery. Such requests will be handled in accordance with our Returns, Exchange & Refund Policy.'] },
        { heading: '8. Customer Support', paragraphs: ['DURGA VENTURES – WELLWITH, Shop No. 6, Upper Ground Floor, Kadri Mallikatte Market Complex, Mangalore – 575002, Karnataka, India. Customer Support: +91 8618486377.'] },
        { heading: '9. Policy Updates', paragraphs: ['DURGA VENTURES reserves the right to update or modify this Shipping & Delivery Policy when required. Any revised policy will be published on the WELLWITH website. By placing an order through the WELLWITH customer store, customers acknowledge this Shipping & Delivery Policy.'] }
      ]
    },
    returns: {
      title: 'Returns, Exchange & Refund Policy',
      intro: 'This policy explains the conditions under which customers can request a return, replacement, exchange or refund for orders placed through the WELLWITH customer store. WELLWITH is operated by DURGA VENTURES, Mangaluru, Karnataka, India.',
      sections: [
        { heading: '1. Eligible Reasons for Returns or Refunds', bullets: ['Damaged products: the product is received physically damaged or damaged during transit.', 'Defective products: the product has a manufacturing defect or is otherwise unfit for use.', 'Incorrect products: a product different from the one ordered has been delivered.', 'Missing products: one or more items paid for are missing from the delivered order.', 'All requests are subject to verification by our support team.'] },
        { heading: '2. Return Request Time Limit', bullets: ['Customers must report a damaged, defective, incorrect or missing product within 48 hours of delivery.', 'Requests submitted after this period may not be accepted unless required under applicable law.', 'Customers should provide their order details and a description of the issue.', 'Photographs or an unboxing video may be requested to help verify the complaint.'] },
        { heading: '3. Products Not Eligible for Return', bullets: ['Products that have been opened, used or partially consumed are generally not eligible for return.', 'Products are not eligible for return merely because the customer has changed their mind or no longer wants them.', 'Products damaged due to improper storage, handling or use after delivery are not eligible for return.', 'These exclusions do not affect a customer’s rights under applicable consumer protection laws or remedies for defective, damaged or incorrectly supplied products.'] },
        { heading: '4. Replacement & Exchange', bullets: ['Where a complaint is verified and approved, WELLWITH may arrange a replacement of the affected product.', 'An exchange may be offered where an appropriate alternative is available and agreed upon.', 'If a replacement or exchange is not reasonably possible, a refund may be issued.', 'The resolution will depend on the nature of the complaint and product availability.'] },
        { heading: '5. Refund Eligibility', bullets: ['The delivered product is verified as damaged or defective.', 'An incorrect product has been delivered and replacement is not possible.', 'A paid item is missing and cannot be supplied.', 'An order cannot be fulfilled by WELLWITH after payment has been received.', 'A refund is otherwise required under applicable law.'] },
        { heading: '6. Refund Processing Time', bullets: ['Once a refund is approved, WELLWITH will initiate the refund through the applicable payment or banking channel.', 'The time taken for the amount to appear in the customer’s account depends on the payment provider, bank or financial institution.', 'Customers will be informed when the refund has been initiated.', 'Any applicable payment-provider or bank processing delays are outside our direct control.'] },
        { heading: '7. Return Shipping & Pickup', bullets: ['Where a return is approved because of a damaged, defective or incorrectly supplied product, WELLWITH will coordinate the return or replacement process.', 'Customers will not be charged return shipping costs for verified issues attributable to WELLWITH.', 'Return pickup or collection arrangements will depend on courier and service availability.', 'Customers should not send products back without first contacting our support team and receiving return instructions.'] },
        { heading: '8. Order Cancellation', bullets: ['Customers who wish to cancel an order should contact our support team as soon as possible.', 'Cancellation requests may be accepted if the order has not yet been dispatched.', 'Once an order has been dispatched, cancellation may no longer be possible.', 'Where an order is successfully cancelled after payment, an eligible refund will be initiated.'] },
        { heading: '9. How to Raise a Return or Refund Request', numbered: ['Order ID or invoice number.', 'Registered mobile number.', 'Description of the issue.', 'Photographs or an unboxing video, if available or requested.'], paragraphs: ['Our team will review the request and communicate the next steps.'] },
        { heading: '10. Customer Support', paragraphs: ['DURGA VENTURES – WELLWITH, Shop No. 6, Upper Ground Floor, Kadri Mallikatte Market Complex, Mangalore – 575002, Karnataka, India. Customer Support: +91 8618486377.'] },
        { heading: '11. Policy Updates', paragraphs: ['DURGA VENTURES reserves the right to update or modify this policy when required. Revised terms will be published on the WELLWITH website. Nothing in this policy is intended to limit any rights or remedies available to customers under applicable Indian consumer protection laws.'] }
      ]
    },
    terms: {
      title: 'Terms & Conditions',
      intro: 'Welcome to the WELLWITH customer store. These Terms & Conditions govern access to and use of the WELLWITH online customer store, operated by DURGA VENTURES, Mangaluru, Karnataka, India. By accessing the store, creating an account or placing an order, you agree to these Terms & Conditions.',
      sections: [
        { heading: '1. About WELLWITH', paragraphs: ['WELLWITH is a customer ordering platform operated by DURGA VENTURES. The platform allows customers to browse available products, place repeat orders, manage delivery details and view their order history. Access to the customer store may be provided through an invitation or access link shared by WELLWITH.'] },
        { heading: '2. Customer Account & Access', bullets: ['Customers may access the store using their registered mobile number.', 'Existing customers may sign in using their registered account credentials.', 'Eligible customers may create an account and set a four-digit PIN when the registration option is available.', 'Customers must provide accurate and current information, including their name, mobile number and delivery address.', 'Customers are responsible for maintaining the confidentiality of their PIN and must not share it or allow unauthorised persons to access their account.', 'Any suspected unauthorised access should be reported to our support team immediately.', 'WELLWITH may restrict or suspend access where misuse, suspicious activity or a security concern is identified.'] },
        { heading: '3. Products & Product Information', bullets: ['Product descriptions, images, prices and other information are displayed to help customers make informed purchasing decisions.', 'Actual product packaging, appearance or labelling may vary slightly from website images.', 'Product availability is subject to stock at the time an order is processed.', 'WELLWITH reserves the right to correct product information or update listings when necessary.', 'Product information should not be treated as a substitute for professional medical advice.', 'Customers should read the product label, ingredients, usage instructions and applicable warnings before using any product.'] },
        { heading: '4. Orders & Order Confirmation', bullets: ['Customers can place orders for products available in the store.', 'Placing an order constitutes an offer to purchase the selected products.', 'An order is subject to acceptance, stock availability and successful payment where applicable.', 'An order confirmation or order status update may be shared through the available communication channels.', 'WELLWITH reserves the right to contact customers to verify order or delivery details.', 'If an order cannot be fulfilled, the customer will be informed and any eligible payment refund will be processed.'] },
        { heading: '5. Pricing & Payments', bullets: ['Product prices and applicable charges will be displayed before checkout.', 'The final order amount will be shown in the checkout summary.', 'Payments may be processed through payment service providers, including Razorpay, using the payment methods made available at checkout.', 'Customers must provide accurate payment information and follow the payment provider’s instructions.', 'WELLWITH does not intentionally collect or store customers’ full card numbers, CVV numbers, UPI PINs or banking passwords.', 'Orders requiring online payment will be processed subject to successful payment confirmation.', 'Any applicable refund will be handled according to the WELLWITH Returns, Exchange & Refund Policy.'] },
        { heading: '6. Shipping & Delivery', paragraphs: ['Orders are processed and dispatched according to the timelines and conditions stated in the WELLWITH Shipping & Delivery Policy. Delivery estimates depend on the destination, postal service availability, Sundays, public holidays and other operational circumstances. Customers are responsible for providing a complete and accurate delivery address.'] },
        { heading: '7. Cancellation, Returns & Refunds', paragraphs: ['Order cancellation, returns, exchanges and refunds are governed by the separate WELLWITH Returns, Exchange & Refund Policy published on the website. Customers are requested to review that policy before placing an order. Nothing in these Terms & Conditions limits rights or remedies available under applicable consumer protection laws.'] },
        { heading: '8. Customer Communications', bullets: ['Customers may receive communications relating to account access and security; order confirmation and status; payment and refund updates; dispatch and delivery information; and customer support and service-related matters.', 'Promotional messages and product offers may be shared through WhatsApp or other available channels where the customer has provided the required consent.', 'Customers may request to stop receiving promotional communications by contacting our support team. Essential transactional and service-related communications may continue where necessary.'] },
        { heading: '9. Acceptable Use', bullets: ['Use the platform only for lawful purposes.', 'Do not attempt to access another customer’s account or bypass account security.', 'Do not interfere with the platform’s operation or security.', 'Do not submit false, misleading or fraudulent orders.', 'Do not attempt to damage, disrupt or gain unauthorised access to the website or its systems.', 'WELLWITH may restrict access where a violation is identified.'] },
        { heading: '10. Intellectual Property', paragraphs: ['The WELLWITH name, branding, logos, website content, product descriptions, graphics and other platform materials are owned by or used with permission by DURGA VENTURES or the respective rights holders. Customers may use the platform for personal shopping purposes only. Website content, branding or materials must not be copied, reproduced, distributed or commercially exploited without prior written permission.'] },
        { heading: '11. Platform Availability', paragraphs: ['WELLWITH aims to keep the customer store available and functional. Temporary interruptions may occur due to maintenance, technical issues, network problems or circumstances beyond our reasonable control. We reserve the right to update, modify, suspend or discontinue any platform feature when necessary.'] },
        { heading: '12. Limitation of Liability', paragraphs: ['To the extent permitted by applicable law, DURGA VENTURES will not be responsible for losses arising from circumstances beyond its reasonable control, including payment-provider outages, postal service disruptions, network failures or unauthorised access resulting from a customer’s failure to protect their account credentials. Nothing in this section excludes or limits liability that cannot legally be excluded or limited under applicable Indian law.'] },
        { heading: '13. Privacy & Personal Information', paragraphs: ['Customer information is collected and processed in accordance with the WELLWITH Privacy Policy. Customers are encouraged to review the Privacy Policy to understand how their personal information is collected, used, stored and shared.'] },
        { heading: '14. Changes to These Terms', paragraphs: ['DURGA VENTURES may revise these Terms & Conditions when required. Updated terms will be published on the WELLWITH website with the revised effective date. Continued use of the platform after an update constitutes acceptance of the revised terms, to the extent permitted by applicable law.'] },
        { heading: '15. Governing Law & Jurisdiction', paragraphs: ['These Terms & Conditions are governed by the laws of India. Subject to applicable consumer protection laws and jurisdictional requirements, disputes arising from the use of the WELLWITH customer store will be subject to the jurisdiction of the competent courts in Mangaluru, Karnataka.'] },
        { heading: '16. Contact & Customer Support', paragraphs: ['DURGA VENTURES – WELLWITH, Shop No. 6, Upper Ground Floor, Kadri Mallikatte Market Complex, Mangalore – 575002, Karnataka, India. Customer Support: +91 8618486377.', 'By accessing or placing an order through the WELLWITH customer store, you acknowledge that you have read and agree to these Terms & Conditions.'] }
      ]
    }
  };
  const active = $derived(policies[activePolicy]);
  function policyHref(key: PolicyKey) { return `?store=1&policy=${key}`; }
</script>

<svelte:head>
  <title>{active.title} · WELLWITH</title>
  <meta name="description" content={`WELLWITH ${active.title.toLowerCase()} for customers of DURGA VENTURES.`} />
  <meta name="robots" content="index,follow" />
</svelte:head>

<div class="policy-shell">
  <header class="policy-header">
    <a class="brand" href="?store=1" aria-label="WELLWITH customer store home"><span>W</span><span class="brand-copy"><strong>WELLWITH</strong><small>Customer store</small></span></a>
    <a class="back-link" href="?store=1">Back to store <span aria-hidden="true">→</span></a>
  </header>
  <main>
    <p class="eyebrow">CUSTOMER INFORMATION</p>
    <h1>Policies &amp; Legal</h1>
    <p class="policy-intro">Please review the policies that apply when using the WELLWITH customer store.</p>
    <nav class="policy-tabs" aria-label="Policies">
      {#each policyLinks as item}
        <a class:active={activePolicy === item.key} href={policyHref(item.key)}>{item.label}</a>
      {/each}
    </nav>
    <article class="policy-document">
      <p class="effective-date">Effective date: {activePolicy==='privacy'?'26 December 2026':'18 December 2026'}</p>
      <h2>{active.title}</h2>
      <p class="policy-lead">{active.intro}</p>
      {#each active.sections as section}
        <section>
          <h3>{section.heading}</h3>
          {#if section.paragraphs}
            {#each section.paragraphs as paragraph}<p>{paragraph}</p>{/each}
          {/if}
          {#if section.bullets}
            <ul>{#each section.bullets as item}<li>{item}</li>{/each}</ul>
          {/if}
          {#if section.numbered}
            <ol>{#each section.numbered as item}<li>{item}</li>{/each}</ol>
          {/if}
        </section>
      {/each}
    </article>
  </main>
  <footer class="policy-footer">
    <strong>DURGA VENTURES · WELLWITH</strong>
    <span>Shop No. 6, Upper Ground Floor, Kadri Mallikatte Market Complex, Mangalore – 575002, Karnataka, India.</span>
    <a href="tel:+918618486377">Customer Support: +91 8618486377</a>
    <nav aria-label="Policy links">{#each policyLinks as item}<a href={policyHref(item.key)}>{item.label}</a>{/each}</nav>
  </footer>
</div>

<style>
  :global(*){box-sizing:border-box}
  :global(body){margin:0;background:#f6f5ef;color:#263426;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  .policy-shell{max-width:1040px;min-height:100vh;margin:0 auto;padding:22px 28px 44px}
  .policy-header{display:flex;align-items:center;justify-content:space-between;padding:4px 0 20px;border-bottom:1px solid #e4e6dc}
  .brand{display:flex;align-items:center;gap:12px;text-decoration:none;color:#263426}
  .brand>span:first-child{display:grid;place-items:center;width:44px;height:44px;background:#344326;color:#fff;border-radius:14px;font-weight:850;font-size:17px}
  .brand-copy strong,.brand-copy small{display:block}.brand-copy strong{font-size:15px;letter-spacing:1.3px}.brand-copy small{font-size:11px;color:#858b7d;margin-top:3px}
  .back-link{font-size:13px;font-weight:750;color:#344326;text-decoration:none}
  main{padding:36px 0 0}.eyebrow{font-size:10px;letter-spacing:2px;color:#95834a;font-weight:850;margin:0 0 9px}
  h1{font-size:clamp(30px,4.5vw,46px);letter-spacing:-1.8px;line-height:1.05;margin:0 0 10px}
  .policy-intro{color:#6e7768;line-height:1.6;margin:0 0 22px}
  .policy-tabs{display:flex;gap:8px;flex-wrap:wrap;border-bottom:1px solid #e4e6dc;padding-bottom:18px}
  .policy-tabs a{display:inline-flex;align-items:center;padding:10px 13px;border:1px solid #e1e5da;border-radius:999px;background:#fff;color:#596450;text-decoration:none;font-size:12px;font-weight:750}
  .policy-tabs a.active{background:#344326;border-color:#344326;color:#fff}
  .policy-document{max-width:820px;margin:24px auto 0;background:#fff;border:1px solid #e7e8df;border-radius:18px;padding:clamp(20px,4vw,38px);box-shadow:0 10px 30px #26342608}
  .effective-date{font-size:11px;color:#8b8060;font-weight:750;margin:0 0 12px}
  .policy-document h2{font-size:28px;letter-spacing:-.8px;margin:0 0 12px;color:#263426}
  .policy-lead{font-size:14px;line-height:1.7;color:#596450;margin:0 0 26px}
  .policy-document section{margin-top:23px}
  .policy-document h3{font-size:15px;line-height:1.4;margin:0 0 9px;color:#344326}
  .policy-document p,.policy-document li{font-size:13px;line-height:1.75;color:#626d5e}
  .policy-document p{margin:0 0 10px}
  .policy-document ul,.policy-document ol{padding-left:22px;margin:8px 0 0}
  .policy-document li{padding-left:3px;margin:0 0 7px}
  .policy-footer{display:grid;gap:8px;border-top:1px solid #e4e6dc;margin-top:34px;padding-top:20px;color:#67715e;font-size:12px;line-height:1.6}
  .policy-footer strong{color:#344326;letter-spacing:.5px}.policy-footer a{color:#344326;text-decoration:underline}
  .policy-footer nav{display:flex;gap:8px 18px;flex-wrap:wrap;margin-top:8px}
  @media(max-width:600px){.policy-shell{padding:14px 16px 34px}.policy-header{padding-bottom:15px}.brand>span:first-child{width:40px;height:40px}.back-link{font-size:12px}.policy-tabs{gap:6px}.policy-tabs a{font-size:11px;padding:9px 11px}.policy-document{border-radius:14px;margin-top:18px}.policy-document h2{font-size:24px}.policy-document p,.policy-document li{font-size:12px}}

  /* Match the storefront design without changing policy content. */
  :global(body){background:#f5f8f4;color:#17342b}
  .policy-shell{max-width:1100px;padding:clamp(14px,3vw,34px) clamp(14px,3vw,36px) 36px}
  .policy-header{gap:10px;padding:0 0 14px;border-color:#dce7df}
  .brand{min-width:0;color:#17342b;gap:10px}.brand>span:first-child{background:#17634b;border-radius:13px;flex:none;font-size:22px}
  .brand-copy small{color:#53645c;font-size:12px}.back-link{display:inline-flex;align-items:center;gap:6px;min-height:42px;color:#17634b;font-size:13px;white-space:nowrap}
  main{padding:clamp(20px,4vw,36px) 0 0}.eyebrow{color:#536f5b;letter-spacing:1.3px}
  h1{font-size:clamp(29px,4.5vw,44px);line-height:1.12;letter-spacing:-1.1px}
  .policy-intro{font-size:14px;color:#53645c}.policy-tabs{gap:8px;border-color:#dce7df;padding-bottom:14px}
  .policy-tabs a{min-height:42px;padding:10px 14px;border-radius:11px;border-color:#dce7df;color:#53645c;font-size:13px}
  .policy-tabs a.active{background:#17634b;border-color:#17634b}
  .policy-document{max-width:870px;border-radius:16px;border-color:#dce7df;box-shadow:0 8px 25px #183c2710}
  .policy-document h2{font-size:clamp(24px,3.5vw,32px);color:#17342b;line-height:1.2}
  .policy-document h3{font-size:17px;color:#17342b}
  .policy-document p,.policy-document li{font-size:15px;color:#53645c;line-height:1.7;overflow-wrap:anywhere}
  .policy-document .effective-date{font-size:12px;color:#536f5b}
  .policy-footer{color:#53645c;border-color:#dce7df}.policy-footer strong{color:#17342b}.policy-footer a{color:#17634b}
  .policy-shell a:focus-visible{outline:3px solid #307b60;outline-offset:3px;border-radius:5px}
  @media(max-width:600px){.policy-shell{padding:12px 13px 24px}.policy-tabs{flex-wrap:nowrap;overflow-x:auto;padding-bottom:10px}.policy-tabs a{flex:0 0 auto;font-size:12px}.policy-document{padding:18px 15px}.policy-document p,.policy-document li{font-size:14px}.brand-copy strong{font-size:14px}.brand-copy small{font-size:11px}.back-link{font-size:12px}}
</style>
