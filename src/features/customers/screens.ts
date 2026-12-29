// Everything here loads as one file. As four files they would cut the shared menu and list code into
// more pieces, and customers, who never see any of this, would download each of those pieces.
export { CustomerFields } from "./customer-fields";
export { CustomerFilter, CustomerInList } from "./customer-filter";
export { CustomerPicker } from "./customer-picker";
export { CustomersDialog } from "./customers-dialog";
export { TicketCustomerDialog } from "./ticket-customer";
