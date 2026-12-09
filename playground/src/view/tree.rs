// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

//! A node's state as a tree the playground can read by field name. The protocol keeps its state
//! private, and saves it with serde: this takes the same fields, with their names, where
//! `serde_json` could not, because the state has maps whose keys are not strings.

use alloy_primitives::Address;
use serde::ser::{
    self, Serialize, SerializeMap, SerializeSeq, SerializeStruct, SerializeStructVariant,
    SerializeTuple, SerializeTupleStruct, SerializeTupleVariant,
};
use std::fmt::Display;

/// A value as serde describes it. An `Option` is its value, or `Unit`.
#[derive(Clone, Debug, PartialEq)]
pub enum Tree {
    Unit,
    Bool(bool),
    Number(u64),
    Text(String),
    List(Vec<Tree>),
    Map(Vec<(Tree, Tree)>),
    Record(Vec<(&'static str, Tree)>),
    /// A variant of an enum, with what it holds: `Unit` for a plain one.
    Variant(&'static str, Box<Tree>),
}

const NOTHING: Tree = Tree::Unit;

impl Tree {
    pub fn of(value: &impl Serialize) -> Tree {
        value
            .serialize(Builder)
            .unwrap_or_else(|Unbuilt(why)| Tree::Text(why))
    }

    /// A field of a record, also through the variant that holds the record. `Unit` without it.
    pub fn get(&self, field: &str) -> &Tree {
        match self {
            Tree::Record(fields) => fields
                .iter()
                .find(|(name, _)| *name == field)
                .map_or(&NOTHING, |(_, value)| value),
            Tree::Variant(_, inside) => inside.get(field),
            _ => &NOTHING,
        }
    }

    /// The name of an enum's variant, or nothing.
    pub fn variant(&self) -> &'static str {
        match self {
            Tree::Variant(name, _) => name,
            _ => "",
        }
    }

    /// What a variant holds.
    pub fn inside(&self) -> &Tree {
        match self {
            Tree::Variant(_, inside) => inside,
            _ => &NOTHING,
        }
    }

    /// The items of a list or a set, or the fields of a tuple.
    pub fn items(&self) -> &[Tree] {
        match self {
            Tree::List(items) => items,
            _ => &[],
        }
    }

    pub fn entries(&self) -> &[(Tree, Tree)] {
        match self {
            Tree::Map(entries) => entries,
            _ => &[],
        }
    }

    pub fn is_unit(&self) -> bool {
        matches!(self, Tree::Unit)
    }

    pub fn number(&self) -> Option<u64> {
        match self {
            Tree::Number(number) => Some(*number),
            _ => None,
        }
    }

    pub fn flag(&self) -> bool {
        matches!(self, Tree::Bool(true))
    }

    pub fn address(&self) -> Option<Address> {
        match self {
            Tree::Text(text) => text.parse().ok(),
            _ => None,
        }
    }

    /// The addresses of a list or a set, or the keys of a map, in their order.
    pub fn addresses(&self) -> Vec<Address> {
        match self {
            Tree::Map(entries) => entries
                .iter()
                .filter_map(|(key, _)| key.address())
                .collect(),
            _ => self.items().iter().filter_map(Tree::address).collect(),
        }
    }
}

/// Why a value has no tree: one of its own `Serialize` implementations refused.
#[derive(Debug)]
struct Unbuilt(String);

impl Display for Unbuilt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Unbuilt {}

impl ser::Error for Unbuilt {
    fn custom<T: Display>(message: T) -> Self {
        Unbuilt(message.to_string())
    }
}

struct Builder;

fn number<T: TryInto<u64> + Display + Copy>(value: T) -> Tree {
    match value.try_into() {
        Ok(number) => Tree::Number(number),
        Err(_) => Tree::Text(value.to_string()),
    }
}

impl ser::Serializer for Builder {
    type Ok = Tree;
    type Error = Unbuilt;
    type SerializeSeq = Items;
    type SerializeTuple = Items;
    type SerializeTupleStruct = Items;
    type SerializeTupleVariant = Items;
    type SerializeMap = Entries;
    type SerializeStruct = Fields;
    type SerializeStructVariant = Fields;

    fn serialize_bool(self, value: bool) -> Result<Tree, Unbuilt> {
        Ok(Tree::Bool(value))
    }

    fn serialize_i8(self, value: i8) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_i16(self, value: i16) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_i32(self, value: i32) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_i64(self, value: i64) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_i128(self, value: i128) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_u8(self, value: u8) -> Result<Tree, Unbuilt> {
        Ok(Tree::Number(value.into()))
    }

    fn serialize_u16(self, value: u16) -> Result<Tree, Unbuilt> {
        Ok(Tree::Number(value.into()))
    }

    fn serialize_u32(self, value: u32) -> Result<Tree, Unbuilt> {
        Ok(Tree::Number(value.into()))
    }

    fn serialize_u64(self, value: u64) -> Result<Tree, Unbuilt> {
        Ok(Tree::Number(value))
    }

    fn serialize_u128(self, value: u128) -> Result<Tree, Unbuilt> {
        Ok(number(value))
    }

    fn serialize_f32(self, value: f32) -> Result<Tree, Unbuilt> {
        Ok(Tree::Text(value.to_string()))
    }

    fn serialize_f64(self, value: f64) -> Result<Tree, Unbuilt> {
        Ok(Tree::Text(value.to_string()))
    }

    fn serialize_char(self, value: char) -> Result<Tree, Unbuilt> {
        Ok(Tree::Text(value.to_string()))
    }

    fn serialize_str(self, value: &str) -> Result<Tree, Unbuilt> {
        Ok(Tree::Text(value.to_owned()))
    }

    fn serialize_bytes(self, value: &[u8]) -> Result<Tree, Unbuilt> {
        Ok(Tree::Text(alloy_primitives::hex::encode_prefixed(value)))
    }

    fn serialize_none(self) -> Result<Tree, Unbuilt> {
        Ok(Tree::Unit)
    }

    fn serialize_some<T: ?Sized + Serialize>(self, value: &T) -> Result<Tree, Unbuilt> {
        value.serialize(self)
    }

    fn serialize_unit(self) -> Result<Tree, Unbuilt> {
        Ok(Tree::Unit)
    }

    fn serialize_unit_struct(self, _: &'static str) -> Result<Tree, Unbuilt> {
        Ok(Tree::Unit)
    }

    fn serialize_unit_variant(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
    ) -> Result<Tree, Unbuilt> {
        Ok(Tree::Variant(variant, Box::new(Tree::Unit)))
    }

    fn serialize_newtype_struct<T: ?Sized + Serialize>(
        self,
        _: &'static str,
        value: &T,
    ) -> Result<Tree, Unbuilt> {
        value.serialize(self)
    }

    fn serialize_newtype_variant<T: ?Sized + Serialize>(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
        value: &T,
    ) -> Result<Tree, Unbuilt> {
        Ok(Tree::Variant(variant, Box::new(value.serialize(self)?)))
    }

    fn serialize_seq(self, length: Option<usize>) -> Result<Items, Unbuilt> {
        Ok(Items::new(None, length))
    }

    fn serialize_tuple(self, length: usize) -> Result<Items, Unbuilt> {
        Ok(Items::new(None, Some(length)))
    }

    fn serialize_tuple_struct(self, _: &'static str, length: usize) -> Result<Items, Unbuilt> {
        Ok(Items::new(None, Some(length)))
    }

    fn serialize_tuple_variant(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
        length: usize,
    ) -> Result<Items, Unbuilt> {
        Ok(Items::new(Some(variant), Some(length)))
    }

    fn serialize_map(self, length: Option<usize>) -> Result<Entries, Unbuilt> {
        Ok(Entries {
            entries: Vec::with_capacity(length.unwrap_or_default()),
            key: None,
        })
    }

    fn serialize_struct(self, _: &'static str, length: usize) -> Result<Fields, Unbuilt> {
        Ok(Fields::new(None, length))
    }

    fn serialize_struct_variant(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
        length: usize,
    ) -> Result<Fields, Unbuilt> {
        Ok(Fields::new(Some(variant), length))
    }
}

fn within(variant: Option<&'static str>, tree: Tree) -> Tree {
    match variant {
        Some(variant) => Tree::Variant(variant, Box::new(tree)),
        None => tree,
    }
}

struct Items {
    variant: Option<&'static str>,
    items: Vec<Tree>,
}

impl Items {
    fn new(variant: Option<&'static str>, length: Option<usize>) -> Self {
        Self {
            variant,
            items: Vec::with_capacity(length.unwrap_or_default()),
        }
    }

    fn push<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        self.items.push(value.serialize(Builder)?);
        Ok(())
    }

    fn finish(self) -> Result<Tree, Unbuilt> {
        Ok(within(self.variant, Tree::List(self.items)))
    }
}

impl SerializeSeq for Items {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        self.push(value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

impl SerializeTuple for Items {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_element<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        self.push(value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

impl SerializeTupleStruct for Items {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        self.push(value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

impl SerializeTupleVariant for Items {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_field<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        self.push(value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

struct Entries {
    entries: Vec<(Tree, Tree)>,
    key: Option<Tree>,
}

impl SerializeMap for Entries {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_key<T: ?Sized + Serialize>(&mut self, key: &T) -> Result<(), Unbuilt> {
        self.key = Some(key.serialize(Builder)?);
        Ok(())
    }

    fn serialize_value<T: ?Sized + Serialize>(&mut self, value: &T) -> Result<(), Unbuilt> {
        let key = self.key.take().unwrap_or(Tree::Unit);
        self.entries.push((key, value.serialize(Builder)?));
        Ok(())
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        Ok(Tree::Map(self.entries))
    }
}

struct Fields {
    variant: Option<&'static str>,
    fields: Vec<(&'static str, Tree)>,
}

impl Fields {
    fn new(variant: Option<&'static str>, length: usize) -> Self {
        Self {
            variant,
            fields: Vec::with_capacity(length),
        }
    }

    fn push<T: ?Sized + Serialize>(
        &mut self,
        name: &'static str,
        value: &T,
    ) -> Result<(), Unbuilt> {
        self.fields.push((name, value.serialize(Builder)?));
        Ok(())
    }

    fn finish(self) -> Result<Tree, Unbuilt> {
        Ok(within(self.variant, Tree::Record(self.fields)))
    }
}

impl SerializeStruct for Fields {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_field<T: ?Sized + Serialize>(
        &mut self,
        name: &'static str,
        value: &T,
    ) -> Result<(), Unbuilt> {
        self.push(name, value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

impl SerializeStructVariant for Fields {
    type Ok = Tree;
    type Error = Unbuilt;

    fn serialize_field<T: ?Sized + Serialize>(
        &mut self,
        name: &'static str,
        value: &T,
    ) -> Result<(), Unbuilt> {
        self.push(name, value)
    }

    fn end(self) -> Result<Tree, Unbuilt> {
        self.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Serialize;
    use std::collections::{BTreeMap, BTreeSet};

    #[derive(Serialize)]
    enum Phase {
        Idle,
        Making(u64),
        Checking {
            done: BTreeSet<u8>,
            left: Option<u32>,
        },
        Both(u8, bool),
    }

    #[derive(Serialize)]
    struct State {
        phase: Phase,
        others: Vec<Phase>,
        fetching: BTreeMap<(u8, String), bool>,
        me: Address,
        nothing: Option<u8>,
    }

    #[test]
    fn a_tree_keeps_the_names_of_fields_and_variants_and_takes_any_key() {
        let state = State {
            phase: Phase::Checking {
                done: BTreeSet::from([2, 5]),
                left: Some(7),
            },
            others: vec![Phase::Idle, Phase::Making(9), Phase::Both(1, true)],
            fetching: BTreeMap::from([((3, "key".to_owned()), true)]),
            me: Address::repeat_byte(0x11),
            nothing: None,
        };
        let tree = Tree::of(&state);
        let phase = tree.get("phase");
        assert_eq!(phase.variant(), "Checking");
        assert_eq!(phase.get("left").number(), Some(7));
        let done: Vec<_> = phase.get("done").items().iter().map(Tree::number).collect();
        assert_eq!(done, [Some(2), Some(5)]);
        let others = tree.get("others").items();
        assert_eq!(others[0].variant(), "Idle");
        assert!(others[0].inside().is_unit());
        assert_eq!(others[1].inside().number(), Some(9));
        assert_eq!(others[2].inside().items()[1], Tree::Bool(true));
        // A key that is a tuple, which JSON has no place for.
        let (key, value) = &tree.get("fetching").entries()[0];
        assert_eq!(key.items()[0].number(), Some(3));
        assert!(value.flag());
        assert_eq!(tree.get("me").address(), Some(Address::repeat_byte(0x11)));
        assert!(tree.get("nothing").is_unit());
        assert!(tree.get("absent").get("deeper").is_unit());
    }
}
