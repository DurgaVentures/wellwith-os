from pathlib import Path
p=Path('/mnt/data/rbac_work/source_rules/Pasted text(20261123-051355).txt')
s=p.read_text()
needle="""    function isSuperAdmin() {
      return signedIn()
        && exists(
          /databases/$(database)/documents/users/$(request.auth.uid)
        )
        && get(
          /databases/$(database)/documents/users/$(request.auth.uid)
        ).data.role == 'super_admin'
        && get(
          /databases/$(database)/documents/users/$(request.auth.uid)
        ).data.status == 'active';
    }
"""
assert needle in s
s=s.replace(needle, needle+"""
    // Role is checked against the active Firestore profile on every request.
    function hasAnyRole(roles) {
      return signedIn()
        && exists(/databases/$(database)/documents/users/$(request.auth.uid))
        && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.status == 'active'
        && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role in roles;
    }
""",1)

def br(start,end,repls):
    global s
    a=s.index(start); b=s.index(end,a); block=s[a:b]
    for old,new in repls:
        if old not in block: raise ValueError(f'Not found in {start}: {old}')
        block=block.replace(old,new,1)
    s=s[:a]+block+s[b:]

# Business collections: preserve each block's existing field and transaction validations.
br('    match /products/{productId} {','    // ==========================================\n    // INVENTORY BATCHES',[("allow read, create, update: if isSuperAdmin();", "allow read, create, update: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager']);")])
br('    match /inventoryBatches/{batchId} {','    // ==========================================\n    // INVENTORY MOVEMENTS',[("allow read, create: if isSuperAdmin();", "allow read, create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'cashier', 'accounts']);"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'cashier', 'accounts'])")])
br('    match /inventoryMovements/{movementId} {','    // ==========================================\n    // CUSTOMER MASTER',[("allow read, create: if isSuperAdmin();", "allow read, create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'cashier', 'accounts']);")])
br('    match /customers/{customerId} {','    // ==========================================\n    // SALES',[("allow read, create, update: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'cashier', 'accounts']);\n      allow create, update: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);")])
br('    match /sales/{saleId} {','    // ==========================================\n    // CUSTOMER PAYMENT RECEIPTS',[("allow read, create: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'cashier', 'accounts']);\n      allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'cashier']);"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])")])
br('    match /customerReceipts/{receiptId} {','    // ==========================================\n    // CUSTOMER CREDIT NOTES',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])")])
br('    match /customerCreditNotes/{creditNoteId} {','    // ==========================================\n    // SALES RETURN PROGRESS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])")])
br('    match /salesReturnProgress/{progressId} {','    // ==========================================\n    // SALES RETURNS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])")])
br('    match /salesReturns/{returnId} {','    // ==========================================\n    // SUPPLIERS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts'])")])
br('    match /suppliers/{supplierId} {','    // ==========================================\n    // PURCHASE INVOICES',[("allow read, create, update: if isSuperAdmin();", "allow read, create, update: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts']);")])
br('    match /purchaseInvoices/{purchaseId} {','    // ==========================================\n    // SUPPLIER PAYMENTS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts'])"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts'])")])
br('    match /supplierPayments/{paymentId} {','    // ==========================================\n    // SUPPLIER DEBIT NOTES',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'accounts'])")])
br('    match /supplierDebitNotes/{debitNoteId} {','    // ==========================================\n    // PURCHASE RETURNS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts'])")])
br('    match /purchaseReturns/{returnId} {','    // ==========================================\n    // PURCHASE RECEIPT PROGRESS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts'])")])
br('    match /purchaseReceiptProgress/{progressId} {','    // ==========================================\n    // PURCHASE GOODS RECEIPTS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager'])"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager'])")])
br('    match /purchaseGoodsReceipts/{receiptId} {','    // ==========================================\n    // BUSINESS SETTINGS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'manager', 'inventory_manager'])")])
br('    match /businessSettings/{settingId} {','    // ==========================================\n    // EXPENSES',[("allow get: if isSuperAdmin();", "allow get: if hasAnyRole(['super_admin', 'owner', 'manager', 'cashier', 'accounts']);"),("allow create, update: if isSuperAdmin();", "allow create, update: if hasAnyRole(['super_admin', 'owner']);")])
br('    match /expenses/{expenseId} {','    // ==========================================\n    // MANUAL JOURNAL ENTRIES',[("allow read, create: if isSuperAdmin();", "allow read, create: if hasAnyRole(['super_admin', 'owner', 'manager', 'accounts']);")])
br('    match /journalEntries/{journalId} {','    // ==========================================\n    // HR & PAYROLL',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'accounts']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'accounts'])")])
br('    match /hrRecords/{recordId} {','    // ==========================================\n    // MARKETING CAMPAIGNS',[("allow read: if isSuperAdmin();", "allow read: if hasAnyRole(['super_admin', 'owner', 'hr']);"),("allow create: if isSuperAdmin()", "allow create: if hasAnyRole(['super_admin', 'owner', 'hr'])"),("allow update: if isSuperAdmin()", "allow update: if hasAnyRole(['super_admin', 'owner', 'hr'])")])
br('    match /marketingCampaigns/{campaignId} {','    // ==========================================\n    // DEFAULT DENY',[("allow read, create, update: if isSuperAdmin();", "allow read, create, update: if hasAnyRole(['super_admin', 'owner', 'manager', 'marketing']);")])

out=Path('/mnt/data/rbac_work/FIRESTORE-RULES-RBAC-V1.txt')
out.write_text(s)
print('wrote',out,'lines',len(s.splitlines()),'bytes',len(s))
