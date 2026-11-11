// Use the library identity frozen on this loan, never the charger's current location or client.
export const rentalLibraryBarcode = (rental = {}) => (
    rental.checkoutMethod === 'barcode' &&
    rental.barcodeProvider === 'library_sierra' &&
    typeof rental.libraryItemBarcode === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(rental.libraryItemBarcode)
        ? rental.libraryItemBarcode
        : ''
);
