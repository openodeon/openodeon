//! Capability compile: adapt a layout to the block types one client can render.
//!
//! A layout holds `screens` and `pages` (each an array or an object of entries), each entry
//! with a `blocks` array. A block is an object with `type: "name@major"`, and may hold child
//! blocks in `children`. For each block the client does not support:
//!
//! 1. Follow the fallback table (`type` to a fallback type, `"unwrap"` or none), repeatedly,
//!    until a supported type or `"unwrap"` is found. With a supported type, the block keeps its
//!    `id`, props and children; only `type` changes. With `"unwrap"`, the block's children take
//!    its place, in order (nothing, when it has none).
//! 2. Otherwise drop it, with its children.
//!
//! Children of a kept or unwrapped block are compiled the same way. Every adaptation is listed
//! in the report, a parent before its children. Values that are not blocks (no string `type`)
//! are dropped. Everything else in the layout is copied unchanged.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use serde_json::Value;

/// Block type to fallback: a block type, [`UNWRAP`], or `None` when the block has no fallback
/// and is dropped.
pub type Fallbacks = HashMap<String, Option<String>>;

/// The fallback that puts a block's children in its place. A block type always holds `@`, so
/// the word cannot be one.
pub const UNWRAP: &str = "unwrap";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Fallback,
    Unwrapped,
    Dropped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportEntry {
    /// The block's `id`, when it has a string one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// The block's original `type` (empty when it had none).
    pub from: String,
    pub outcome: Outcome,
    /// The type the block was turned into.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Compiled {
    pub layout: Value,
    pub report: Vec<ReportEntry>,
}

/// Compile `layout` for a client that renders the block types in `capabilities`.
pub fn compile_layout(
    layout: &Value,
    capabilities: &HashSet<String>,
    fallbacks: &Fallbacks,
) -> Compiled {
    let mut c = Compiler {
        caps: capabilities,
        fallbacks,
        report: Vec::new(),
    };
    let mut out = layout.clone();
    for key in ["screens", "pages"] {
        match out.get_mut(key) {
            Some(Value::Array(list)) => list.iter_mut().for_each(|s| c.screen(s)),
            Some(Value::Object(map)) => map.values_mut().for_each(|s| c.screen(s)),
            _ => {}
        }
    }
    Compiled {
        layout: out,
        report: c.report,
    }
}

struct Compiler<'a> {
    caps: &'a HashSet<String>,
    fallbacks: &'a Fallbacks,
    report: Vec<ReportEntry>,
}

impl Compiler<'_> {
    fn screen(&mut self, screen: &mut Value) {
        if let Some(Value::Array(blocks)) = screen.get_mut("blocks") {
            self.blocks(blocks);
        }
    }

    fn blocks(&mut self, blocks: &mut Vec<Value>) {
        let old = std::mem::take(blocks);
        for block in old {
            self.block(block, blocks);
        }
    }

    /// Compile one block and push what it becomes (nothing, itself or its children) on `out`.
    fn block(&mut self, block: Value, out: &mut Vec<Value>) {
        let block_id = block.get("id").and_then(Value::as_str).map(str::to_string);
        let Some(from) = block
            .get("type")
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            self.report.push(ReportEntry {
                block_id,
                from: String::new(),
                outcome: Outcome::Dropped,
                to: None,
            });
            return;
        };
        let mut block = if self.caps.contains(&from) {
            block
        } else {
            match self.fallback(&from) {
                Some(Target::Type(to)) => {
                    let mut b = block;
                    if let Some(obj) = b.as_object_mut() {
                        obj.insert("type".into(), Value::String(to.clone()));
                    }
                    self.report.push(ReportEntry {
                        block_id,
                        from,
                        outcome: Outcome::Fallback,
                        to: Some(to),
                    });
                    b
                }
                Some(Target::Unwrap) => {
                    self.report.push(ReportEntry {
                        block_id,
                        from,
                        outcome: Outcome::Unwrapped,
                        to: None,
                    });
                    let mut block = block;
                    if let Some(Value::Array(children)) = block.get_mut("children") {
                        for child in std::mem::take(children) {
                            self.block(child, out);
                        }
                    }
                    return;
                }
                None => {
                    self.report.push(ReportEntry {
                        block_id,
                        from,
                        outcome: Outcome::Dropped,
                        to: None,
                    });
                    return;
                }
            }
        };
        if let Some(Value::Array(children)) = block.get_mut("children") {
            self.blocks(children);
        }
        out.push(block);
    }

    /// Where the fallback chain of `from` ends: the first supported type or `"unwrap"` along
    /// it, if any. Stops on a cycle.
    fn fallback(&self, from: &str) -> Option<Target> {
        let mut seen = HashSet::from([from.to_string()]);
        let mut cur = self.fallbacks.get(from)?.as_ref()?;
        loop {
            if cur == UNWRAP {
                return Some(Target::Unwrap);
            }
            if self.caps.contains(cur) {
                return Some(Target::Type(cur.clone()));
            }
            if !seen.insert(cur.clone()) {
                return None;
            }
            cur = self.fallbacks.get(cur)?.as_ref()?;
        }
    }
}

enum Target {
    Type(String),
    Unwrap,
}
