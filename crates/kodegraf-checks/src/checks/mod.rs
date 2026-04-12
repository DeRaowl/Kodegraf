pub mod boundary;
pub mod column_exists;
pub mod deprecated;
pub mod enum_value;
pub mod export_exists;
pub mod fn_exists;
pub mod fn_signature;
pub mod import_exists;
pub mod model_field;
pub mod route_exists;
pub mod test_exists;
pub mod type_field;

use crate::check::Check;

/// Return all registered check implementations.
pub fn all_checks() -> Vec<Box<dyn Check>> {
    vec![
        Box::new(import_exists::ImportExistsCheck),
        Box::new(fn_exists::FnExistsCheck),
        Box::new(fn_signature::FnSignatureCheck),
        Box::new(enum_value::EnumValueCheck),
        Box::new(type_field::TypeFieldCheck),
        Box::new(export_exists::ExportExistsCheck),
        Box::new(column_exists::ColumnExistsCheck),
        Box::new(model_field::ModelFieldCheck),
        Box::new(boundary::BoundaryCheck),
        Box::new(deprecated::DeprecatedCheck),
        Box::new(route_exists::RouteExistsCheck),
        Box::new(test_exists::TestExistsCheck),
    ]
}
