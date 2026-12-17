export const MAX_FILE_SIZE_MB = 10;
export const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

export const ACCEPTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const ACCEPTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];

export function validateSelectedFile(file) {
  if (!file) {
    return 'Please select a document file.';
  }

  const ext = `.${(file.name.split('.').pop() || '').toLowerCase()}`;
  const validType =
    ACCEPTED_MIME_TYPES.has(file.type) || ACCEPTED_EXTENSIONS.includes(ext);

  if (!validType) {
    return 'Unsupported file format. Please upload JPG, JPEG, PNG, WEBP, or PDF.';
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `File exceeds the ${MAX_FILE_SIZE_MB} MB size limit.`;
  }

  if (file.size === 0) {
    return 'The selected file is empty.';
  }

  return null;
}

export function formatFileSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDurationMs(ms = 0) {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function maskAadhaarDisplay(value) {
  if (!value) return '';
  const digits = String(value).replace(/\D/g, '');
  if (digits.length !== 12) return 'XXXX XXXX XXXX';
  return `XXXX XXXX ${digits.slice(8, 12)}`;
}

export function formatFieldLabel(key) {
  const labels = {
    fullName: 'Full Name',
    fatherName: "Father's Name",
    dateOfBirth: 'Date of Birth',
    yearOfBirth: 'Year of Birth',
    gender: 'Gender',
    aadhaarNumber: 'Aadhaar Number',
    panNumber: 'PAN Number',
    address: 'Address',
    pinCode: 'PIN Code',
    invoiceNumber: 'Invoice Number',
    invoiceDate: 'Invoice Date',
    sellerName: 'Seller Name',
    customerName: 'Customer Name',
    gstNumber: 'GST Number',
    subtotal: 'Subtotal',
    taxAmount: 'Tax Amount',
    totalAmount: 'Total Amount',
    transporterName: 'Transporter Name',
    consignmentNumber: 'Consignment Note No.',
    date: 'Date',
    consignorName: 'Consignor',
    consignorGstin: "Consignor's GSTIN",
    consigneeName: 'Consignee',
    consigneeGstin: "Consignee's GSTIN",
    origin: 'From (Origin)',
    destination: 'To (Destination)',
    truckNumber: 'Truck / Vehicle No.',
    ewayBillNumber: 'E-Way Bill No.',
    packages: 'Packages / Boxes',
    weight: 'Weight',
    remarks: 'Remarks',
    policyNumber: 'Policy Number',
    insurerName: 'Insurer',
    insuredName: 'Insured Name',
    vehicleNumber: 'Vehicle Number',
    startDate: 'Start Date',
    expiryDate: 'Date of Expiry',
    expiryStatus: 'Validity Status',
    dlNumber: 'DL Number',
    holderName: 'Holder Name',
    fatherOrHusbandName: 'Father / Husband Name',
    issueDate: 'Issue Date',
    vehicleClasses: 'Vehicle Classes (COV)',
    bloodGroup: 'Blood Group',
    registrationNumber: 'Registration Number',
    ownerName: 'Owner Name',
    chassisNumber: 'Chassis Number',
    engineNumber: 'Engine Number',
    vehicleClass: 'Vehicle Class',
    makeModel: 'Maker / Model',
    fuelType: 'Fuel Type',
    registrationDate: 'Registration Date',
    hypothecatedTo: 'Hypothecated To',
    slipNumber: 'Slip Number',
    biltyNumber: 'Bilty / LR Number',
    driverName: 'Driver Name',
    material: 'Material / Goods',
    freightAmount: 'Freight Amount',
    advanceAmount: 'Advance Amount',
    balanceAmount: 'Balance Amount',
    documentSummary: 'Document Summary',
    paragraphCount: 'Paragraphs',
    lineCount: 'Lines',
    wordCount: 'Words',
    pageCount: 'Pages',
  };
  return (
    labels[key] ||
    key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())
  );
}

export function getGeminiBadgeInfo(gemini) {
  if (!gemini) {
    return { tone: 'stone', shortLabel: 'Local OCR', fullLabel: 'Local OCR Only' };
  }
  if (gemini.status === 'used' || gemini.used) {
    return {
      tone: 'emerald',
      shortLabel: 'Gemini AI',
      fullLabel: gemini.model ? `Gemini AI (${gemini.model})` : 'Processed by Gemini AI',
    };
  }
  if (gemini.status === 'failed') {
    return {
      tone: 'rose',
      shortLabel: 'Gemini Failed',
      fullLabel: gemini.error ? `Gemini Failed: ${gemini.error}` : 'Gemini API Failed',
    };
  }
  return {
    tone: 'stone',
    shortLabel: 'Local OCR',
    fullLabel: gemini.message || 'Local OCR Only (Gemini not needed)',
  };
}

export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
