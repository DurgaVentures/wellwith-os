
<script lang="ts">
  import { observeComponentAuth } from '../../services/firebase/componentAuth';
  import { collection, doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
  import { auth, db } from '../../services/firebase/client';
  import { canAccessModule } from '../../permissions/rbac';

  let { onShiftAccessChange = () => {} }: { onShiftAccessChange?: (ready: boolean, shiftId?: string) => void } = $props();

  type Shift = {
    id: string;
    cashierUid: string;
    cashierName: string;
    status: string;
    openingCash: number;
    closingCash?: number;
    openedAt?: any;
    openedAtClient?: string;
    handoverFromShiftId?: string | null;
    closedAt?: any;
    closingNote?: string;
  };

  let ready = $state(false);
  let allowed = $state(false);
  let loading = $state(true);
  let saving = $state(false);

  let active = $state<Shift | null>(null);
  let previousShift = $state<Shift | null>(null);

  let openingCash = $state('');
  let closingCash = $state('');
  let closingNote = $state('');

  let pettyAmount = $state('');
  let pettyDescription = $state('');
  let pettyCategory = $state('Other');

  let error = $state('');
  let notice = $state('');
  let expanded = $state(false);

  let currentUid = $state('');
  let currentName = $state('');
  let canManage = $state(false);

  const money = (n: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(Number.isFinite(n) ? n : 0);

  // Safely normalize values received from HTML number inputs.
  const inputText = (value: unknown) => String(value ?? '').trim();

  const controlRef = () => doc(db!, 'cashierShifts', 'active-control');

  async function refresh() {
    const user = auth?.currentUser;

    if (!db || !user) {
      allowed = false;
      active = null;
      onShiftAccessChange(false);
      loading = false;
      return;
    }

    loading = true;
    error = '';

    try {
      const profile = await getDoc(doc(db!, 'users', user.uid));

      if (
        !profile.exists() ||
        profile.data().status !== 'active' ||
        !canAccessModule(profile.data().role, 'pos')
      ) {
        allowed = false;
        active = null;
        onShiftAccessChange(false);
        return;
      }

      const role = String(profile.data().role ?? '');

      currentUid = user.uid;

      currentName = String(
        profile.data().displayName ??
        profile.data().name ??
        profile.data().employeeName ??
        user.displayName ??
        'POS cashier'
      );

      canManage = ['super_admin', 'owner', 'manager', 'accounts'].includes(role);
      allowed = true;

      const control = await getDoc(controlRef());

      previousShift = null;

      if (
        control.exists() &&
        control.data().status === 'open' &&
        control.data().activeShiftId
      ) {
        const shiftSnap = await getDoc(
          doc(db!, 'cashierShifts', String(control.data().activeShiftId))
        );

        active = shiftSnap.exists()
          ? { id: shiftSnap.id, ...shiftSnap.data() } as Shift
          : null;
      } else {
        active = null;

        const previousId = control.exists()
          ? String(control.data().lastClosedShiftId ?? '')
          : '';

        if (previousId) {
          const previousSnap = await getDoc(
            doc(db!, 'cashierShifts', previousId)
          );

          previousShift = previousSnap.exists()
            ? { id: previousSnap.id, ...previousSnap.data() } as Shift
            : null;
        }
      }

      onShiftAccessChange(
        Boolean(active && active.cashierUid === currentUid && active.status === 'open'),
        active && active.cashierUid === currentUid && active.status === 'open'
          ? active.id
          : undefined
      );

    } catch (e) {
      error = e instanceof Error
        ? e.message
        : 'Unable to load cashier shift.';

      onShiftAccessChange(false);

    } finally {
      loading = false;
      ready = true;
    }
  }

  async function openShift() {
    error = '';
    notice = '';

    if (!db || !currentUid) return;

    const amount = Number(openingCash);

    if (
      inputText(openingCash) === '' ||
      !Number.isFinite(amount) ||
      amount < 0
    ) {
      error = 'Enter a valid non-negative opening cash float.';
      return;
    }

    saving = true;

    try {
      const control = controlRef();
      const shift = doc(collection(db!, 'cashierShifts'));

      await runTransaction(db!, async tx => {
        const current = await tx.get(control);

        if (
          current.exists() &&
          current.data().status === 'open' &&
          current.data().activeShiftId
        ) {
          throw new Error(
            'A cashier shift is already open. Close or resolve it before opening another shift.'
          );
        }

        const previousId = current.exists()
          ? String(current.data().lastClosedShiftId ?? '')
          : '';

        let previous: any = null;

        if (previousId) {
          const previousSnap = await tx.get(
            doc(db!, 'cashierShifts', previousId)
          );

          if (!previousSnap.exists()) {
            throw new Error(
              'The previous cashier shift record is missing. Ask a manager to investigate before opening the drawer.'
            );
          }

          previous = previousSnap.data();

          if (previous.status !== 'reviewed') {
            throw new Error(
              'The previous cashier shift must be reconciled by Accounts or a manager before the next cashier can take the drawer.'
            );
          }

          const expectedFloat = Number(previous.closingCash);

          if (
            !Number.isFinite(expectedFloat) ||
            Math.round(amount * 100) !== Math.round(expectedFloat * 100)
          ) {
            throw new Error(
              `Opening float must match the previous verified closing cash of ${money(expectedFloat)}. Count the drawer again or ask a manager to correct the prior shift record.`
            );
          }
        }

        const normalizedAmount = Math.round(amount * 100) / 100;

        tx.set(shift, {
          cashierUid: currentUid,
          cashierName: currentName,
          status: 'open',
          openingCash: normalizedAmount,
          openedAt: serverTimestamp(),
          openedAtClient: new Date().toISOString(),
          createdAt: serverTimestamp(),
          createdBy: currentUid,
          handoverFromShiftId: previousId || null,
          handoverConfirmed: Boolean(previousId),
          handoverConfirmedBy: previousId ? currentUid : null
        });

        tx.set(control, {
          status: 'open',
          activeShiftId: shift.id,
          lastClosedShiftId: previousId || null,
          updatedAt: serverTimestamp(),
          updatedBy: currentUid
        });
      });

      openingCash = '';

      notice = previousShift
        ? `Drawer accepted from ${previousShift.cashierName}. Opening float matches the reconciled closing cash.`
        : 'First cashier shift opened. Record all cash activity against this single store drawer.';

      await refresh();

    } catch (e) {
      error = e instanceof Error
        ? e.message
        : 'Unable to open cashier shift.';

    } finally {
      saving = false;
    }
  }

  async function recordPettyCash() {
    error = '';
    notice = '';

    if (
      !db ||
      !active ||
      active.cashierUid !== currentUid ||
      active.status !== 'open'
    ) {
      error = 'Only the assigned cashier can record petty cash against an open shift.';
      return;
    }

    const shift = active;
    const amount = Number(pettyAmount);

    if (
      inputText(pettyAmount) === '' ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100000
    ) {
      error = 'Enter a petty cash amount greater than zero and not above ₹1,00,000.';
      return;
    }

    if (!inputText(pettyDescription)) {
      error = 'Enter what the cash was used for.';
      return;
    }

    saving = true;

    try {
      const control = controlRef();
      const shiftRef = doc(db!, 'cashierShifts', shift.id);
      const expenseRef = doc(collection(db!, 'expenses'));

      const date = new Date();

      const expenseDate =
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

      const expenseNo =
        `PC-${expenseDate.replace(/-/g, '')}-${expenseRef.id.slice(0, 6).toUpperCase()}`;

      await runTransaction(db!, async tx => {
        const [controlSnap, shiftSnap] = await Promise.all([
          tx.get(control),
          tx.get(shiftRef)
        ]);

        if (
          !controlSnap.exists() ||
          controlSnap.data().status !== 'open' ||
          controlSnap.data().activeShiftId !== shift.id
        ) {
          throw new Error(
            'The store drawer is no longer open. Refresh before recording petty cash.'
          );
        }

        if (
          !shiftSnap.exists() ||
          shiftSnap.data().status !== 'open' ||
          shiftSnap.data().cashierUid !== currentUid
        ) {
          throw new Error('This shift is not open for your account.');
        }

        tx.set(expenseRef, {
          expenseNo,
          expenseDate,
          category: pettyCategory,
          description: inputText(pettyDescription),
          vendorName: '',
          vendorGstin: '',
          vendorStateCode: '',
          supplierInvoiceNo: '',
          amountEntered: Number(amount.toFixed(2)),
          amountIncludesGst: true,
          taxableAmount: Number(amount.toFixed(2)),
          gstRate: 0,
          gstAmount: 0,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 0,
          itcEligible: false,
          itcAmount: 0,
          totalAmount: Number(amount.toFixed(2)),
          paymentMode: 'Cash',
          paymentReference: '',
          attachmentUrl: '',
          attachments: [],
          reviewStatus: 'awaiting_document',
          reviewNote: '',
          notes: 'Petty cash withdrawal recorded against cashier shift.',
          status: 'paid',
          recordedFrom: 'cashier_shift',
          cashierShiftId: shift.id,
          createdAt: serverTimestamp(),
          createdBy: currentUid,
          createdByName: currentName
        });
      });

      pettyAmount = '';
      pettyDescription = '';

      notice =
        `Petty cash of ${money(amount)} recorded. It will be included in shift cash-out reconciliation.`;

    } catch (e) {
      error = e instanceof Error
        ? e.message
        : 'Unable to record petty cash.';

    } finally {
      saving = false;
    }
  }

  async function closeShift() {
    error = '';
    notice = '';

    if (!db || !active) return;

    const amount = Number(closingCash);

    if (
      inputText(closingCash) === '' ||
      !Number.isFinite(amount) ||
      amount < 0
    ) {
      error = 'Enter a valid non-negative physical closing cash count.';
      return;
    }

    const managerOverride = active.cashierUid !== currentUid;

    if (managerOverride && !canManage) {
      error = 'Only the cashier who opened this shift or a manager can close it.';
      return;
    }

    if (managerOverride && closingNote.trim().length < 12) {
      error =
        'Manager emergency closure requires a detailed reason of at least 12 characters.';
      return;
    }

    const shift = active;

    saving = true;

    try {
      const shiftRef = doc(db!, 'cashierShifts', shift.id);
      const control = controlRef();

      const managerEventRef = managerOverride
        ? doc(collection(db!, 'cashierShifts', shift.id, 'managerEvents'))
        : null;

      await runTransaction(db!, async tx => {
        const [shiftSnap, controlSnap] = await Promise.all([
          tx.get(shiftRef),
          tx.get(control)
        ]);

        if (!shiftSnap.exists() || shiftSnap.data().status !== 'open') {
          throw new Error(
            'This shift is no longer open. Refresh and review its status.'
          );
        }

        if (
          shiftSnap.data().cashierUid !== currentUid &&
          !canManage
        ) {
          throw new Error('You cannot close another cashier’s shift.');
        }

        if (
          !controlSnap.exists() ||
          controlSnap.data().activeShiftId !== shift.id
        ) {
          throw new Error(
            'The active shift control does not match this session.'
          );
        }

        tx.update(shiftRef, {
          status: 'pending_review',
          closingCash: Math.round(amount * 100) / 100,
          closedAt: serverTimestamp(),
          closedAtClient: new Date().toISOString(),
          closingNote: managerOverride
            ? `MANAGER EMERGENCY CLOSE: ${closingNote.trim()}`
            : closingNote.trim(),
          closedBy: currentUid,
          closedByName: currentName,
          ...(managerEventRef
            ? { lastManagerEventId: managerEventRef.id }
            : {})
        });

        tx.set(control, {
          status: 'closed',
          activeShiftId: null,
          lastClosedShiftId: shift.id,
          updatedAt: serverTimestamp(),
          updatedBy: currentUid
        });

        if (managerEventRef) {
          tx.set(managerEventRef, {
            eventType: 'emergency_close',
            reason: closingNote.trim(),
            physicalCash: Math.round(amount * 100) / 100,
            previousStatus: 'open',
            newStatus: 'pending_review',
            actorUid: currentUid,
            createdAt: serverTimestamp()
          });
        }
      });

      closingCash = '';
      closingNote = '';

      notice =
        'Physical count saved. The shift is awaiting Accounts / Manager reconciliation.';

      await refresh();

    } catch (e) {
      error = e instanceof Error
        ? e.message
        : 'Unable to close cashier shift.';

    } finally {
      saving = false;
    }
  }

  if (auth) {
    observeComponentAuth(auth, () => void refresh());
  } else {
    loading = false;
  }
</script>

{#if allowed}
  <section class="shift-panel">
    <button
      class="shift-heading"
      onclick={() => expanded = !expanded}
      aria-expanded={expanded}
    >
      <span>
        <b>Cashier shift</b>
        <small>
          {#if loading}
            Checking shift status…
          {:else if active}
            Drawer open · {active.cashierName}
          {:else}
            No active drawer session
          {/if}
        </small>
      </span>

      <span class:open={!!active} class="shift-state">
        {active ? 'OPEN' : 'CLOSED'}
      </span>

      <span class="shift-chevron">{expanded ? '−' : '+'}</span>
    </button>

    {#if expanded}
      {#if error}
        <p class="shift-error">{error}</p>
      {/if}

      {#if notice}
        <p class="shift-notice">{notice}</p>
      {/if}

      {#if loading}
        <p class="shift-muted">Loading current shift…</p>

      {:else if active}
        <div class="shift-summary">
          <div>
            <small>Opened by</small>
            <b>{active.cashierName}</b>
          </div>

          <div>
            <small>Opening float</small>
            <b>{money(active.openingCash)}</b>
          </div>

          <div>
            <small>Started</small>
            <b>
              {active.openedAt?.toDate
                ? active.openedAt.toDate().toLocaleString('en-IN')
                : active.openedAtClient || '—'}
            </b>
          </div>

          {#if active.handoverFromShiftId}
            <div class="shift-handover-confirmed">
              <small>Drawer handover</small>
              <b>Accepted from previous reconciled shift</b>
            </div>
          {/if}
        </div>

        {#if active.cashierUid === currentUid}
          <div class="petty-cash-box">
            <div class="shift-section-heading">
              <span class="shift-section-icon">−₹</span>
              <span>
                <b>Petty cash / cash expense</b>
                <small>Record cash taken from this drawer. It will reduce expected closing cash during manager reconciliation.</small>
              </span>
            </div>

            <label>
              Expense category
              <select bind:value={pettyCategory}>
                <option>Travel & conveyance</option>
                <option>Fuel</option>
                <option>Office supplies</option>
                <option>Repairs & maintenance</option>
                <option>Courier & delivery</option>
                <option>Food & staff welfare</option>
                <option>Other</option>
              </select>
            </label>

            <label>
              Amount (₹)
              <input
                type="number"
                min="0.01"
                max="100000"
                step="0.01"
                bind:value={pettyAmount}
                placeholder="Cash withdrawn"
              />
            </label>

            <label>
              Purpose / description
              <input
                bind:value={pettyDescription}
                maxlength="180"
                placeholder="What was the cash used for?"
              />
            </label>

            <button
              class="shift-secondary"
              onclick={recordPettyCash}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Record cash expense'}
            </button>
          </div>
        {/if}

        {#if active.cashierUid === currentUid || canManage}
          {#if active.cashierUid !== currentUid}
            <p class="shift-muted">
              Manager override: enter a detailed reason (minimum 12 characters).
              The intervention will be recorded in the manager event history.
            </p>
          {/if}

          <div class="shift-close-box">
            <div class="shift-section-heading">
              <span class="shift-section-icon">₹</span>
              <span>
                <b>Close and reconcile drawer</b>
                <small>Count the physical cash before submitting the shift.</small>
              </span>
            </div>

            <label>
              Physical cash counted at close
              <input
                type="number"
                min="0"
                step="0.01"
                bind:value={closingCash}
                placeholder="Enter drawer cash"
              />
            </label>

            <label>
              Closing note <span class="shift-optional">Optional</span>
              <input
                bind:value={closingNote}
                maxlength="300"
                placeholder="Explain any shortage or excess"
              />
            </label>

            <button
              class="shift-primary"
              onclick={closeShift}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Submit cash count & close shift'}
            </button>
          </div>

        {:else}
          <p class="shift-muted">
            This drawer is assigned to another cashier. Ask a manager to close it.
          </p>
        {/if}

      {:else}
        {#if previousShift}
          <div class="handover-card">
            <b>Previous cashier handover</b>

            <span>Outgoing cashier: {previousShift.cashierName}</span>

            <span>
              Previous shift status:
              {previousShift.status.replaceAll('_', ' ')}
            </span>

            <span>
              Verified closing cash:
              {previousShift.closingCash === undefined
                ? 'Not recorded'
                : money(previousShift.closingCash)}
            </span>

            {#if previousShift.status !== 'reviewed'}
              <strong>
                Handover is locked until Accounts / Manager completes reconciliation.
              </strong>
            {:else}
              <strong class="handover-ready">
                Ready for incoming cashier. Count the drawer and enter the exact amount below.
              </strong>
            {/if}
          </div>

        {:else}
          <p class="shift-muted">
            No previous shift is recorded. Enter the verified opening float
            for the first shift. Only one shared store cash drawer can be open at a time.
          </p>
        {/if}

        <label>
          Opening cash float
          <input
            type="number"
            min="0"
            step="0.01"
            bind:value={openingCash}
            placeholder={previousShift?.closingCash === undefined
              ? 'Enter starting cash'
              : `Must equal ${money(previousShift.closingCash)}`}
          />
        </label>

        <button
          class="shift-primary"
          onclick={openShift}
          disabled={saving || (!!previousShift && previousShift.status !== 'reviewed')}
        >
          {saving
            ? 'Opening…'
            : previousShift
              ? 'Confirm drawer handover & open shift'
              : 'Open first cashier shift'}
        </button>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .shift-panel {
    margin: 0 0 18px;
    overflow: hidden;
    color: #24372c;
    background: #fff;
    border: 1px solid #dfe8df;
    border-radius: 18px;
    box-shadow: 0 8px 24px rgba(31, 57, 39, .055);
  }

  .shift-heading {
    width: 100%;
    min-height: 76px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 20px;
    border: 0;
    border-bottom: 1px solid #edf1ed;
    background: linear-gradient(110deg, #f7faf6, #fff);
    color: #24372c;
    text-align: left;
    cursor: pointer;
  }

  .shift-heading > span:first-child {
    display: grid;
    gap: 5px;
    flex: 1;
  }

  .shift-heading b { font-size: 16px; font-weight: 750; letter-spacing: -.02em; }
  .shift-heading small, .shift-muted { color: #718076; font-size: 12px; }
  .shift-state { padding: 6px 11px; border-radius: 999px; background: #eef1ee; color: #66736a; font-size: 10px; font-weight: 800; letter-spacing: .07em; }
  .shift-state.open { background: #e5f4e9; color: #267044; }
  .shift-chevron { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: #edf3ee; color: #315d45; font-size: 20px; }

  .shift-summary {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    padding: 20px 20px 16px;
  }
  .shift-summary > div { min-width: 0; padding: 14px 15px; border: 1px solid #edf1ed; border-radius: 12px; background: #f8faf8; }
  .shift-summary small, .shift-summary b { display: block; }
  .shift-summary small { color: #78867c; font-size: 11px; font-weight: 600; }
  .shift-summary b { margin-top: 7px; color: #2b3e31; font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; }
  .shift-summary .shift-handover-confirmed { grid-column: 1 / -1; background: #eff8f1; border-color: #dcefe0; }

  .petty-cash-box, .shift-close-box {
    margin: 4px 20px 18px;
    padding: 18px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    border: 1px solid #e4ebe4;
    border-radius: 14px;
    background: #f8faf8;
  }
  .shift-section-heading { grid-column: 1 / -1; display: flex; align-items: center; gap: 12px; margin-bottom: 2px; }
  .shift-section-icon { display: grid; place-items: center; flex: 0 0 38px; height: 38px; border-radius: 11px; background: #e8f2e9; color: #315d45; font-size: 19px; font-weight: 800; }
  .shift-section-heading > span:last-child { display: grid; gap: 4px; }
  .shift-section-heading b, .petty-cash-box > b { color: #2b4032; font-size: 14px; font-weight: 750; }
  .shift-section-heading small, .petty-cash-box > small { color: #77847a; font-size: 11px; line-height: 1.5; }
  .petty-cash-box > small { grid-column: 1 / -1; margin-top: -8px; }

  .shift-panel label, .petty-cash-box label, .shift-close-box label {
    min-width: 0;
    display: grid;
    align-content: start;
    gap: 7px;
    padding: 0;
    color: #56665b;
    font-size: 11px;
    font-weight: 650;
  }
  .shift-panel input, .petty-cash-box select, .petty-cash-box input, .shift-close-box input {
    width: 100%;
    min-height: 44px;
    box-sizing: border-box;
    padding: 10px 12px;
    border: 1px solid #dce5dc;
    border-radius: 9px;
    outline: none;
    background: #fff;
    color: #273a2d;
    font: inherit;
    font-size: 13px;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .shift-panel input:focus, .petty-cash-box select:focus, .petty-cash-box input:focus, .shift-close-box input:focus { border-color: #6c9878; box-shadow: 0 0 0 3px rgba(75, 125, 88, .12); }
  .petty-cash-box select { appearance: auto; }
  .petty-cash-box label:nth-of-type(3) { grid-column: 1 / -1; }
  .shift-optional { color: #98a39a; font-size: 10px; font-weight: 500; }

  .shift-primary, .shift-secondary {
    min-height: 42px;
    padding: 11px 16px;
    border-radius: 9px;
    font-size: 12px;
    font-weight: 750;
    cursor: pointer;
    transition: transform .15s ease, background .15s ease;
  }
  .shift-primary { justify-self: start; margin: 0 20px 20px; border: 0; background: #315d45; color: #fff; }
  .shift-close-box .shift-primary { grid-column: 1 / -1; justify-self: start; margin: 0; }
  .shift-secondary { justify-self: start; border: 1px solid #c8d8ca; background: #fff; color: #315d45; }
  .shift-primary:hover:not(:disabled), .shift-secondary:hover:not(:disabled) { transform: translateY(-1px); }
  .shift-primary:disabled, .shift-secondary:disabled { opacity: .55; cursor: not-allowed; }

  .shift-error, .shift-notice { margin: 14px 20px 0; padding: 12px 14px; border-radius: 10px; font-size: 12px; line-height: 1.5; }
  .shift-error { border: 1px solid #f3d4cd; background: #fff3f0; color: #a43e2e; }
  .shift-notice { border: 1px solid #d7eadb; background: #eff8f1; color: #286b43; }
  .shift-muted { margin: 14px 20px; line-height: 1.6; }

  .handover-card { margin: 16px 20px; padding: 16px; display: grid; gap: 8px; border: 1px solid #e2eae1; border-radius: 12px; background: #f8faf8; color: #637168; font-size: 12px; }
  .handover-card > b { color: #304638; font-size: 14px; }
  .handover-card strong { color: #a43e2e; font-size: 12px; }
  .handover-card .handover-ready { color: #286b43; }
  .shift-review-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

  @media (max-width: 700px) {
    .shift-heading { min-height: 68px; padding: 13px 15px; }
    .shift-summary { grid-template-columns: 1fr 1fr; padding: 14px; gap: 9px; }
    .shift-summary > div:last-child { grid-column: 1 / -1; }
    .petty-cash-box, .shift-close-box { margin: 4px 14px 14px; padding: 14px; gap: 12px; }
    .shift-error, .shift-notice { margin: 12px 14px 0; }
    .shift-primary { margin: 0 14px 14px; }
  }
  @media (max-width: 440px) {
    .petty-cash-box, .shift-close-box { grid-template-columns: 1fr; }
    .petty-cash-box label:nth-of-type(3), .shift-section-heading, .petty-cash-box > small, .shift-close-box .shift-primary { grid-column: 1; }
    .shift-summary { grid-template-columns: 1fr 1fr; }
    .shift-summary b { font-size: 12px; }
  }
</style>
